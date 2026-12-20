import {
  createIncidentRecord,
  normalizeLogEvent,
  presentLogEvent,
  validateLogBatch
} from '../../shared/index.js';
import {
  classifyIncidentSeverity,
  computeErrorFingerprint,
  isIncidentCandidate,
  shouldTriggerReinvestigation,
  updateBurstWindow
} from '../services/incidentDetector.js';
import { correlateEvents } from '../services/incidentCorrelator.js';

function extractEventsFromRecord(record) {
  const parsed = typeof record.body === 'string' ? JSON.parse(record.body) : record.body;
  if (parsed && Array.isArray(parsed.events)) {
    return validateLogBatch(parsed.events);
  }
  return [normalizeLogEvent(parsed)];
}

export function createLogProcessor({
  config,
  dynamoRepository,
  s3Repository,
  aiJobPublisher,
  logger,
  onLogStored = null
}) {
  const useMemory =
    config.useLocalMemoryFallback && !process.env.AWS_LAMBDA_FUNCTION_NAME;
  const logsTable = useMemory ? '' : config.dynamoLogsTable;
  const processedTable = useMemory ? '' : config.dynamoProcessedEventsTable;
  const incidentsTable = useMemory ? '' : config.dynamoIncidentsTable;
  const evidenceBucket = useMemory ? '' : config.s3EvidenceBucket;

  const fingerprintLocks = new Map();

  async function withFingerprintLock(lockKey, fn) {
    const prev = fingerprintLocks.get(lockKey) || Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => {});
    fingerprintLocks.set(lockKey, tail);
    try {
      return await next;
    } finally {
      if (fingerprintLocks.get(lockKey) === tail) {
        fingerprintLocks.delete(lockKey);
      }
    }
  }

  async function processSingleEvent(event) {
    const claim = await dynamoRepository.claimProcessedEvent(processedTable, event.eventId);
    if (!claim.claimed) {
      logger.debug('Skipping duplicate log event', { eventId: event.eventId });
      return { status: 'duplicate', eventId: event.eventId };
    }

    let logEvidenceKey = null;
    const serializedBytes = Buffer.byteLength(JSON.stringify(event), 'utf8');
    if (serializedBytes > config.s3EvidenceThresholdBytes) {
      logEvidenceKey = `logs/${event.projectId}/${event.eventId}.json`;
      await s3Repository.putEvidenceBundle(evidenceBucket, logEvidenceKey, event);
    }

    const storedRecord = {
      ...event,
      evidenceKey: logEvidenceKey
    };
    await dynamoRepository.putLog(logsTable, storedRecord);

    if (typeof onLogStored === 'function') {
      try {
        onLogStored(presentLogEvent(storedRecord));
      } catch (err) {
        logger?.debug?.('Live log stream notification error', { message: err.message });
      }
    }

    if (!isIncidentCandidate(event)) {
      return { status: 'stored', eventId: event.eventId };
    }

    const fingerprint = computeErrorFingerprint(event);
    return withFingerprintLock(`${event.projectId}#${fingerprint}`, async () => {
      const existing = await dynamoRepository.findOpenIncidentByFingerprint(
        incidentsTable,
        event.projectId,
        fingerprint
      );

      if (existing) {
        const burstTimestamps = updateBurstWindow(
          existing.burstTimestamps || [existing.firstSeenAt],
          event.timestamp,
          config.incidentBurstWindowMs
        );
        const nextSeverity = classifyIncidentSeverity(
          event.level,
          burstTimestamps.length,
          config.incidentBurstThreshold
        );
        const relatedEventIds = [
          ...new Set([...(existing.relatedEventIds || []), event.eventId])
        ].slice(-50);

        const updatedIncident = await dynamoRepository.updateIncidentOccurrence(incidentsTable, {
          projectId: event.projectId,
          incidentId: existing.incidentId,
          severity: nextSeverity,
          lastSeenAt: event.timestamp,
          relatedEventIds,
          burstTimestamps,
          correlation: existing.correlation
        });

        const reinvestigate = shouldTriggerReinvestigation(existing, event, {
          cooldownMs: config.aiReinvestigateCooldownMs ?? 600000,
          nextSeverity,
          burstCount: burstTimestamps.length,
          burstThreshold: config.incidentBurstThreshold
        });

        if (reinvestigate.trigger) {
          if (typeof dynamoRepository.updateIncidentAnalysisStatus === 'function') {
            await dynamoRepository.updateIncidentAnalysisStatus(incidentsTable, {
              projectId: event.projectId,
              incidentId: existing.incidentId,
              aiJobStatus: 'queued'
            });
          }
          await aiJobPublisher.publishAnalysisJob({
            incident: { ...(updatedIncident || existing), source: event.source },
            evidenceKey: existing.evidenceKey,
            relatedEvents: [event],
            origin: 'automatic'
          });
          logger.info('Triggered automatic AI re-investigation for existing incident', {
            incidentId: existing.incidentId,
            reason: reinvestigate.reason,
            burstCount: burstTimestamps.length
          });
        }

        logger.info('Deduplicated error into existing incident', {
          incidentId: existing.incidentId,
          fingerprint,
          burstCount: burstTimestamps.length,
          reinvestigated: reinvestigate.trigger
        });

        return {
          status: 'deduplicated',
          eventId: event.eventId,
          incidentId: existing.incidentId,
          aiTriggered: reinvestigate.trigger
        };
      }

      const recentLogs = await dynamoRepository.queryProjectLogs(logsTable, {
        projectId: event.projectId,
        limit: 50
      });
      const correlation = correlateEvents(event, recentLogs, {
        windowMs: config.incidentBurstWindowMs
      });

      const relatedIds = [...new Set([event.eventId, ...correlation.relatedEventIds])].slice(0, 50);
      const incident = createIncidentRecord({
        projectId: event.projectId,
        service: event.service,
        environment: event.environment,
        title: `${event.service}: ${event.message.slice(0, 120)}`,
        severity: classifyIncidentSeverity(event.level, 1, config.incidentBurstThreshold),
        relatedEventIds: relatedIds,
        fingerprint,
        occurrenceCount: 1,
        correlation: {
          source: event.source,
          signalsSummary: correlation.signalsSummary,
          causalityNote: correlation.causalityNote
        },
        aiJobStatus: 'queued'
      });

      incident.source = event.source;
      incident.burstTimestamps = [event.timestamp];
      incident.firstSeenAt = event.timestamp;
      incident.lastSeenAt = event.timestamp;

      const evidenceKey = `incidents/${event.projectId}/${incident.incidentId}.json`;
      await s3Repository.putEvidenceBundle(evidenceBucket, evidenceKey, {
        incident,
        triggerEvent: event,
        correlatedEvents: correlation.correlatedEvents,
        causalityNote: correlation.causalityNote
      });
      incident.evidenceKey = evidenceKey;

      try {
        await dynamoRepository.putIncident(incidentsTable, incident);
      } catch (err) {
        await s3Repository.deleteEvidenceBundle?.(evidenceBucket, evidenceKey).catch(() => {});
        throw err;
      }

      await aiJobPublisher.publishAnalysisJob({
        incident,
        evidenceKey,
        relatedEvents: [event, ...recentLogs.slice(0, 10)],
        origin: 'automatic'
      });

      logger.info('Created new incident and dispatched AI analysis job', {
        incidentId: incident.incidentId,
        fingerprint,
        evidenceKey
      });

      return { status: 'incident_created', eventId: event.eventId, incidentId: incident.incidentId };
    });
  }

  return {
    async processSqsEvent(sqsEvent) {
      const records = Array.isArray(sqsEvent?.Records) ? sqsEvent.Records : [];
      const batchItemFailures = [];
      const results = [];

      for (const record of records) {
        try {
          const events = extractEventsFromRecord(record);
          for (const evt of events) {
            const outcome = await processSingleEvent(evt);
            results.push(outcome);
          }
        } catch (err) {
          logger.warn('Failed to process SQS record; reporting partial batch failure', {
            messageId: record?.messageId,
            error: err.message
          });
          if (record?.messageId) {
            batchItemFailures.push({ itemIdentifier: record.messageId });
          }
        }
      }

      return { batchItemFailures, results };
    }
  };
}
