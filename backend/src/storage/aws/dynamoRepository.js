import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand
} from '@aws-sdk/lib-dynamodb';
import { buildLogFacets, matchesLogFilters } from '../../shared/index.js';

export function createDynamoMemoryState() {
  return {
    heartbeats: new Map(),
    projects: new Map(),
    logs: [],
    processedEvents: new Set(),
    incidents: new Map(),
    analysisResults: new Map()
  };
}

export function createDynamoRepository({
  region,
  docClient = null,
  memoryStore = new Map(),
  memoryState = createDynamoMemoryState()
} = {}) {
  const client = docClient || DynamoDBDocumentClient.from(new DynamoDBClient({ region }));

  return {
    memoryState,

    async putHeartbeat(tableName, heartbeat) {
      const item = {
        ...heartbeat,
        updatedAt: new Date().toISOString()
      };

      if (!tableName) {
        const key = `${heartbeat.projectId}:${heartbeat.agentId}`;
        memoryStore.set(key, item);
        memoryState.heartbeats.set(key, item);
        return { item, mode: 'memory-fallback' };
      }

      await client.send(new PutCommand({ TableName: tableName, Item: item }));
      return { item, mode: 'dynamodb' };
    },

    async queryProjectAgents(tableName, projectId) {
      if (!tableName) {
        return [...memoryState.heartbeats.values()]
          .filter((hb) => hb.projectId === projectId)
          .sort((a, b) => String(b.updatedAt || b.timestamp).localeCompare(String(a.updatedAt || a.timestamp)));
      }

      const res = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'projectId = :pid',
          ExpressionAttributeValues: { ':pid': projectId }
        })
      );
      return res.Items || [];
    },

    async claimProcessedEvent(tableName, eventId, ttlSeconds = 7 * 24 * 3600) {
      if (!tableName) {
        if (memoryState.processedEvents.has(eventId)) {
          return { claimed: false, mode: 'memory-fallback' };
        }
        memoryState.processedEvents.add(eventId);
        return { claimed: true, mode: 'memory-fallback' };
      }

      const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
      try {
        await client.send(
          new PutCommand({
            TableName: tableName,
            Item: {
              eventId,
              processedAt: new Date().toISOString(),
              expiresAt
            },
            ConditionExpression: 'attribute_not_exists(eventId)'
          })
        );
        return { claimed: true, mode: 'dynamodb' };
      } catch (err) {
        if (err?.name === 'ConditionalCheckFailedException') {
          return { claimed: false, mode: 'dynamodb' };
        }
        throw err;
      }
    },

    async putProject(tableName, project) {
      const item = {
        ...project,
        entityType: 'PROJECT'
      };

      if (!tableName) {
        memoryState.projects.set(project.projectId, item);
        return { item, mode: 'memory-fallback' };
      }

      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: item,
          ConditionExpression: 'attribute_not_exists(projectId)'
        })
      );
      return { item, mode: 'dynamodb' };
    },

    async listProjects(tableName, { limit = 50, ownerId = null } = {}) {
      if (!tableName) {
        return [...memoryState.projects.values()]
          .filter((p) => (!ownerId ? true : p.ownerId === ownerId))
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
          .slice(0, limit);
      }

      const res = await client.send(
        new QueryCommand({
          TableName: tableName,
          IndexName: 'ByEntityType',
          KeyConditionExpression: 'entityType = :et',
          ...(ownerId
            ? {
                FilterExpression: 'ownerId = :oid',
                ExpressionAttributeValues: { ':et': 'PROJECT', ':oid': ownerId }
              }
            : { ExpressionAttributeValues: { ':et': 'PROJECT' } }),
          ScanIndexForward: false,
          Limit: limit
        })
      );
      return res.Items || [];
    },

    async getProjectById(tableName, projectId) {
      if (!tableName) {
        return memoryState.projects.get(projectId) || null;
      }

      const res = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: { projectId }
        })
      );
      return res.Item || null;
    },

    async putLog(tableName, logRecord, { ttlDays = 30 } = {}) {
      const expiresAt = Math.floor(Date.now() / 1000) + ttlDays * 86400;
      const item = {
        ...logRecord,
        sk: `${logRecord.timestamp}#${logRecord.eventId}`,
        serviceKey: `${logRecord.projectId}#${logRecord.service}`,
        expiresAt
      };

      if (!tableName) {
        memoryState.logs.push(item);
        return { item, mode: 'memory-fallback' };
      }

      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: item
        })
      );
      return { item, mode: 'dynamodb' };
    },

    async queryProjectLogs(tableName, opts = {}) {
      const { items } = await this.queryProjectLogsPaginated(tableName, opts);
      return items;
    },

    async queryProjectLogsPaginated(
      tableName,
      { projectId, source, service, container, level, incidentId, search, from, to, limit = 50, nextToken = null } = {}
    ) {
      if (!tableName) {
        const filtered = memoryState.logs
          .filter((l) =>
            matchesLogFilters(l, { projectId, source, service, container, level, incidentId, search, from, to })
          )
          .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));

        const offset = nextToken ? Number(Buffer.from(nextToken, 'base64url').toString('utf8')) || 0 : 0;
        const page = filtered.slice(offset, offset + limit);
        const hasMore = offset + limit < filtered.length;
        return {
          items: page,
          nextToken: hasMore ? Buffer.from(String(offset + limit), 'utf8').toString('base64url') : null
        };
      }

      const exclusiveStartKey = nextToken
        ? JSON.parse(Buffer.from(nextToken, 'base64url').toString('utf8'))
        : undefined;

      const filterParts = [];
      const exprNames = {};
      const exprValues = {};

      const normalizedSource = typeof source === 'string' ? source.trim().toLowerCase() : '';
      if (normalizedSource && normalizedSource !== 'all') {
        filterParts.push('#src = :src');
        exprNames['#src'] = 'source';
        exprValues[':src'] = normalizedSource;
      }

      if (level) {
        filterParts.push('#lvl = :lvl');
        exprNames['#lvl'] = 'level';
        exprValues[':lvl'] = String(level).trim().toLowerCase();
      }

      if (container) {
        filterParts.push('(contains(containerId, :cntr) OR contains(metadata.containerName, :cntr))');
        exprValues[':cntr'] = String(container).trim();
      }

      if (search) {
        filterParts.push('(contains(#msg, :search) OR contains(service, :search) OR contains(#srcAttr, :search) OR contains(containerId, :search))');
        exprNames['#msg'] = 'message';
        exprNames['#srcAttr'] = 'source';
        exprValues[':search'] = String(search).trim();
      }

      let indexName;
      let keyExpr;

      if (incidentId) {
        indexName = 'ByIncidentTimestamp';
        keyExpr = 'incidentId = :iid';
        exprValues[':iid'] = incidentId;
        if (from && to) {
          keyExpr += ' AND #ts BETWEEN :from AND :to';
          exprNames['#ts'] = 'timestamp';
          exprValues[':from'] = from;
          exprValues[':to'] = to;
        }
      } else if (service) {
        indexName = 'ByServiceTimestamp';
        keyExpr = 'serviceKey = :sk';
        exprValues[':sk'] = `${projectId}#${service}`;
        if (from && to) {
          keyExpr += ' AND #ts BETWEEN :from AND :to';
          exprNames['#ts'] = 'timestamp';
          exprValues[':from'] = from;
          exprValues[':to'] = to;
        } else if (from) {
          keyExpr += ' AND #ts >= :from';
          exprNames['#ts'] = 'timestamp';
          exprValues[':from'] = from;
        } else if (to) {
          keyExpr += ' AND #ts <= :to';
          exprNames['#ts'] = 'timestamp';
          exprValues[':to'] = to;
        }
      } else {
        keyExpr = 'projectId = :pid';
        exprValues[':pid'] = projectId;
        if (from && to) {
          keyExpr += ' AND sk BETWEEN :from AND :to';
          exprValues[':from'] = from;
          exprValues[':to'] = `${to}#\uffff`;
        } else if (from) {
          keyExpr += ' AND sk >= :from';
          exprValues[':from'] = from;
        } else if (to) {
          keyExpr += ' AND sk <= :to';
          exprValues[':to'] = `${to}#\uffff`;
        }
      }

      const res = await client.send(
        new QueryCommand({
          TableName: tableName,
          ...(indexName ? { IndexName: indexName } : {}),
          KeyConditionExpression: keyExpr,
          ...(filterParts.length > 0 ? { FilterExpression: filterParts.join(' AND ') } : {}),
          ...(Object.keys(exprNames).length > 0 ? { ExpressionAttributeNames: exprNames } : {}),
          ExpressionAttributeValues: exprValues,
          ScanIndexForward: false,
          Limit: limit,
          ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {})
        })
      );

      return {
        items: res.Items || [],
        nextToken: res.LastEvaluatedKey
          ? Buffer.from(JSON.stringify(res.LastEvaluatedKey), 'utf8').toString('base64url')
          : null
      };
    },

    async getProjectLogFacets(tableName, projectId, { source = '' } = {}) {
      if (!tableName) {
        const projectLogs = memoryState.logs.filter((l) => l.projectId === projectId);
        return buildLogFacets(projectLogs, source);
      }

      const res = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'projectId = :pid',
          ExpressionAttributeValues: { ':pid': projectId },
          ScanIndexForward: false,
          Limit: 500
        })
      );
      return buildLogFacets(res.Items || [], source);
    },

    async putIncident(tableName, incident) {
      const item = {
        ...incident,
        fingerprintKey: incident.fingerprint
          ? `${incident.projectId}#${incident.fingerprint}`
          : undefined
      };

      if (!tableName) {
        memoryState.incidents.set(incident.incidentId, item);
        return { item, mode: 'memory-fallback' };
      }

      await client.send(new PutCommand({ TableName: tableName, Item: item }));
      return { item, mode: 'dynamodb' };
    },

    async findOpenIncidentByFingerprint(tableName, projectId, fingerprint) {
      const fingerprintKey = `${projectId}#${fingerprint}`;

      if (!tableName) {
        return (
          [...memoryState.incidents.values()].find(
            (inc) => inc.fingerprintKey === fingerprintKey && inc.status !== 'resolved'
          ) || null
        );
      }

      const res = await client.send(
        new QueryCommand({
          TableName: tableName,
          IndexName: 'ByFingerprint',
          KeyConditionExpression: 'fingerprintKey = :fk',
          FilterExpression: '#st <> :resolved',
          ExpressionAttributeNames: { '#st': 'status' },
          ExpressionAttributeValues: {
            ':fk': fingerprintKey,
            ':resolved': 'resolved'
          },
          ScanIndexForward: false,
          Limit: 1
        })
      );
      return res.Items?.[0] || null;
    },

    async updateIncidentOccurrence(
      tableName,
      { projectId, incidentId, severity, lastSeenAt, relatedEventIds, burstTimestamps, correlation }
    ) {
      if (!tableName) {
        const existing = memoryState.incidents.get(incidentId);
        if (!existing) return null;
        const updated = {
          ...existing,
          occurrenceCount: (existing.occurrenceCount || 1) + 1,
          severity: severity || existing.severity,
          lastSeenAt,
          relatedEventIds,
          burstTimestamps,
          correlation: correlation || existing.correlation,
          updatedAt: new Date().toISOString()
        };
        memoryState.incidents.set(incidentId, updated);
        return updated;
      }

      const now = new Date().toISOString();
      const res = await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key: { projectId, incidentId },
          UpdateExpression:
            'SET occurrenceCount = if_not_exists(occurrenceCount, :one) + :one, severity = :sev, lastSeenAt = :lastSeen, relatedEventIds = :relIds, burstTimestamps = :burstTs, correlation = :corr, updatedAt = :now',
          ExpressionAttributeValues: {
            ':one': 1,
            ':sev': severity,
            ':lastSeen': lastSeenAt,
            ':relIds': relatedEventIds,
            ':burstTs': burstTimestamps,
            ':corr': correlation,
            ':now': now
          },
          ReturnValues: 'ALL_NEW'
        })
      );
      return res.Attributes;
    },

    async queryProjectIncidents(tableName, { projectId, status, limit = 50 } = {}) {
      if (!tableName) {
        return [...memoryState.incidents.values()]
          .filter((inc) => inc.projectId === projectId)
          .filter((inc) => (!status ? true : inc.status === status))
          .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
          .slice(0, limit);
      }

      const res = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'projectId = :pid',
          ...(status
            ? {
                FilterExpression: '#st = :st',
                ExpressionAttributeNames: { '#st': 'status' }
              }
            : {}),
          ExpressionAttributeValues: {
            ':pid': projectId,
            ...(status ? { ':st': status } : {})
          },
          Limit: limit
        })
      );
      return res.Items || [];
    },

    async getIncidentById(tableName, incidentId) {
      if (!tableName) {
        return memoryState.incidents.get(incidentId) || null;
      }

      const res = await client.send(
        new QueryCommand({
          TableName: tableName,
          IndexName: 'ByIncidentId',
          KeyConditionExpression: 'incidentId = :iid',
          ExpressionAttributeValues: { ':iid': incidentId },
          Limit: 1
        })
      );
      return res.Items?.[0] || null;
    },

    async putAnalysisResultIdempotent(tableName, resultRecord) {
      const key = `${resultRecord.incidentId}#${resultRecord.analysisId}`;

      if (!tableName) {
        if (memoryState.analysisResults.has(key)) {
          return { saved: false, duplicate: true, item: memoryState.analysisResults.get(key), mode: 'memory-fallback' };
        }
        memoryState.analysisResults.set(key, resultRecord);
        return { saved: true, duplicate: false, item: resultRecord, mode: 'memory-fallback' };
      }

      try {
        await client.send(
          new PutCommand({
            TableName: tableName,
            Item: resultRecord,
            ConditionExpression: 'attribute_not_exists(analysisId)'
          })
        );
        return { saved: true, duplicate: false, item: resultRecord, mode: 'dynamodb' };
      } catch (err) {
        if (err?.name === 'ConditionalCheckFailedException') {
          return { saved: false, duplicate: true, item: resultRecord, mode: 'dynamodb' };
        }
        throw err;
      }
    },

    async updateIncidentAnalysisStatus(tableName, { projectId, incidentId, aiJobStatus, analysisId, model }) {
      const now = new Date().toISOString();

      if (!tableName) {
        const existing = memoryState.incidents.get(incidentId);
        if (!existing) return null;
        const updated = {
          ...existing,
          status: aiJobStatus === 'completed' ? 'analyzed' : existing.status,
          aiJobStatus,
          latestAnalysisId: analysisId,
          aiModel: model,
          analyzedAt: now,
          updatedAt: now
        };
        memoryState.incidents.set(incidentId, updated);
        return updated;
      }

      const res = await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key: { projectId, incidentId },
          UpdateExpression:
            'SET #st = :st, aiJobStatus = :aiStatus, latestAnalysisId = :aid, aiModel = :model, analyzedAt = :now, updatedAt = :now',
          ExpressionAttributeNames: { '#st': 'status' },
          ExpressionAttributeValues: {
            ':st': aiJobStatus === 'completed' ? 'analyzed' : 'open',
            ':aiStatus': aiJobStatus,
            ':aid': analysisId,
            ':model': model,
            ':now': now
          },
          ReturnValues: 'ALL_NEW'
        })
      );
      return res.Attributes;
    },

    async getAnalysisResultsByIncidentId(tableName, incidentId) {
      if (!tableName) {
        return [...memoryState.analysisResults.values()]
          .filter((r) => r.incidentId === incidentId)
          .sort((a, b) => String(b.receivedAt || b.generatedAt).localeCompare(String(a.receivedAt || a.generatedAt)));
      }

      const res = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'incidentId = :iid',
          ExpressionAttributeValues: { ':iid': incidentId }
        })
      );
      return (res.Items || []).sort((a, b) =>
        String(b.receivedAt || b.generatedAt).localeCompare(String(a.receivedAt || a.generatedAt))
      );
    }
  };
}
