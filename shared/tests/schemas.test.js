import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLogEvent,
  validateLogBatch,
  validateAiAnalysisResponse,
  validateHeartbeat,
  ValidationError,
  PayloadTooLargeError
} from '../src/index.js';

describe('@btm/shared logEventSchema', () => {
  it('normalizes valid docker log event and assigns UTC timestamp + UUID', () => {
    const result = normalizeLogEvent({
      projectId: 'proj-1',
      source: 'Docker',
      service: 'api-gateway',
      level: 'ERROR',
      message: 'Connection refused\u0000',
      timestamp: '2026-12-17T12:00:00+05:30',
      agentId: 'agent-local-1'
    });

    assert.ok(result.eventId);
    assert.equal(result.source, 'docker');
    assert.equal(result.level, 'error');
    assert.equal(result.timestamp, '2026-12-17T06:30:00.000Z');
    assert.equal(result.message, 'Connection refused');
    assert.equal(result.traceId, null);
    assert.deepEqual(result.metadata, {});
  });

  it('rejects unsupported log sources', () => {
    assert.throws(
      () =>
        normalizeLogEvent({
          projectId: 'proj-1',
          source: 'ftp',
          service: 'api',
          level: 'info',
          message: 'hello',
          agentId: 'agent-1'
        }),
      ValidationError
    );
  });

  it('enforces batch size limits', () => {
    const oversized = Array.from({ length: 101 }, () => ({
      projectId: 'proj-1',
      source: 'docker',
      service: 'api',
      level: 'info',
      message: 'ok',
      agentId: 'agent-1'
    }));
    assert.throws(() => validateLogBatch(oversized), PayloadTooLargeError);
  });
});

describe('@btm/shared aiAnalysisSchema & heartbeatSchema', () => {
  it('validates structured AI hypothesis response', () => {
    const valid = validateAiAnalysisResponse({
      incidentId: 'inc-1',
      summary: 'Database pool exhaustion likely caused 502s.',
      hypotheses: [
        {
          statement: 'Postgres max_connections reached during traffic spike',
          confidence: 'medium',
          evidence: ['evt-1', 'evt-2']
        }
      ],
      affectedServices: ['backend-api'],
      suggestedActions: ['Inspect Postgres connection pool settings']
    });

    assert.equal(valid.hypotheses.length, 1);
    assert.equal(valid.hypotheses[0].confidence, 'medium');
  });

  it('validates agent heartbeat payload', () => {
    const hb = validateHeartbeat({
      agentId: 'agent-1',
      projectId: 'proj-1',
      connectors: ['docker', 'cloudwatch']
    });

    assert.equal(hb.status, 'healthy');
    assert.deepEqual(hb.connectors, ['docker', 'cloudwatch']);
  });
});
