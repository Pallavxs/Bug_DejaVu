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
          <h2 className="text-2xl font-bold text-white">System &amp; Agent Health</h2>
          <p className="mt-1 text-sm text-slate-400">
            Foundation status check against backend <code className="text-indigo-300">GET /v1/health</code>
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          disabled={status === 'loading'}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
        >
          {status === 'loading' ? 'Checking...' : 'Refresh Status'}
        </button>
      </div>

      {status === 'failed' && (
        <Card title="Backend Unreachable" subtitle="Ensure the local backend or API Gateway is running">
          <div className="flex items-center justify-between">
            <p className="text-sm text-rose-300">{error}</p>
            <StatusBadge value="failed" />
          </div>
        </Card>
      )}

      {data && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="Backend Service" subtitle={`Environment: ${data.environment}`}>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-slate-400">Overall Status</dt>
                <dd><StatusBadge value={data.status} /></dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-400">Service</dt>
                <dd className="font-mono text-slate-200">{data.service}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-400">Last Checked</dt>
                <dd className="text-slate-300">{formatTimestamp(lastCheckedAt)}</dd>
              </div>
            </dl>
          </Card>

          <Card title="Subsystem Boundaries" subtitle="Configured AWS &amp; optional AI integrations">
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-slate-400">SQS Log Queue</dt>
                <dd><StatusBadge value={data.subsystems?.sqsLogQueue} /></dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-400">DynamoDB Heartbeats</dt>
                <dd><StatusBadge value={data.subsystems?.dynamoHeartbeats} /></dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-400">S3 Evidence Bucket</dt>
                <dd><StatusBadge value={data.subsystems?.s3EvidenceBucket} /></dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-400">Ollama (Optional)</dt>
                <dd><StatusBadge value={data.subsystems?.ollama?.status} /></dd>
              </div>
            </dl>
          </Card>
        </div>
      )}
    </div>
  );
}
