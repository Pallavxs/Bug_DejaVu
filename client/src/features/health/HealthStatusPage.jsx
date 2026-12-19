import { Card } from '../../components/Card.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { useHealthCheck } from '../../hooks/useHealthCheck.js';
import { formatTimestamp } from '../../utils/formatters.js';

export function HealthStatusPage() {
  const { data, status, error, lastCheckedAt, refresh } = useHealthCheck();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-[var(--bdv-text)]">System &amp; Agent Health</h2>
          <p className="mt-1 text-sm text-[var(--bdv-text-muted)]">
            Foundation status check against backend <code className="text-[var(--bdv-accent-text)]">GET /v1/health</code>
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          disabled={status === 'loading'}
          className="rounded-lg bg-[var(--bdv-accent)] px-4 py-2 text-sm font-medium text-[var(--bdv-accent-contrast)] hover:bg-[var(--bdv-accent-hover)] disabled:opacity-50 cursor-pointer"
        >
          {status === 'loading' ? 'Checking...' : 'Refresh Status'}
        </button>
      </div>

      {status === 'failed' && (
        <Card title="Backend Unreachable" subtitle="Ensure the local backend or API Gateway is running">
          <div className="flex items-center justify-between">
            <p className="text-sm text-[var(--bdv-badge-error-text)]">{error}</p>
            <StatusBadge value="failed" />
          </div>
        </Card>
      )}

      {data && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="Backend Service" subtitle={`Environment: ${data.environment}`}>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-[var(--bdv-text-muted)]">Overall Status</dt>
                <dd><StatusBadge value={data.status} /></dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--bdv-text-muted)]">Service</dt>
                <dd className="font-mono text-[var(--bdv-text-secondary)]">{data.service}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--bdv-text-muted)]">Last Checked</dt>
                <dd className="text-[var(--bdv-text-secondary)]">{formatTimestamp(lastCheckedAt)}</dd>
              </div>
            </dl>
          </Card>

          <Card title="Subsystem Boundaries" subtitle="Configured AWS &amp; optional AI integrations">
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-[var(--bdv-text-muted)]">SQS Log Queue</dt>
                <dd><StatusBadge value={data.subsystems?.sqsLogQueue} /></dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--bdv-text-muted)]">DynamoDB Heartbeats</dt>
                <dd><StatusBadge value={data.subsystems?.dynamoHeartbeats} /></dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--bdv-text-muted)]">S3 Evidence Bucket</dt>
                <dd><StatusBadge value={data.subsystems?.s3EvidenceBucket} /></dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--bdv-text-muted)]">Ollama (Optional)</dt>
                <dd><StatusBadge value={data.subsystems?.ollama?.status} /></dd>
              </div>
            </dl>
          </Card>
        </div>
      )}
    </div>
  );
}
