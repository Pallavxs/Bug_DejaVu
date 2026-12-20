import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { redactSensitiveText } from '../../src/collectors/redaction/redactor.js';
import { normalizeAgentLog } from '../../src/collectors/normalizer/logNormalizer.js';
import { DockerConnector } from '../../src/collectors/connectors/docker/dockerConnector.js';
import { createLogger } from '../../src/utils/logger.js';

describe('@btm/agent redactor & normalizer', () => {
  it('redacts bearer tokens, AWS keys, and DB passwords', () => {
    const raw =
      'Auth failed with Bearer eyJhbGciOiJIUzI1NiJ9.abc.xyz using AKIA1234567890ABCDEF and postgres://admin:supersecret@db:5432/app';
    const redacted = redactSensitiveText(raw);

    assert.ok(!redacted.includes('eyJhbGciOiJIUzI1NiJ9'));
    assert.ok(!redacted.includes('AKIA1234567890ABCDEF'));
    assert.ok(!redacted.includes('supersecret'));
    assert.ok(redacted.includes('[REDACTED]'));
    assert.ok(redacted.includes('[REDACTED_AWS_KEY]'));
  });

  it('normalizes raw docker record into unified log event', () => {
    const event = normalizeAgentLog(
      {
        source: 'docker',
        service: 'orders-api',
        containerId: 'abc123def456',
        message: 'ERROR: database connection failed token=mysecret123'
      },
      {
        projectId: 'proj-1',
        environment: 'production',
        agentId: 'agent-1'
      }
    );

    assert.equal(event.level, 'error');
    assert.equal(event.source, 'docker');
    assert.equal(event.environment, 'production');
    assert.ok(!event.message.includes('mysecret123'));
  });

  it('refuses unauthenticated http:// Docker socket connections', () => {
    const logger = createLogger('test', 'error');
    assert.throws(
      () => new DockerConnector({ socketPath: 'http://0.0.0.0:2375', logger }),
      /unauthenticated HTTP/
    );
  });
});
