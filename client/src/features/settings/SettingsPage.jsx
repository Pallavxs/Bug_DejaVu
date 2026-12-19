import { useSelector } from 'react-redux';
import { Card } from '../../components/Card.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { CopyButton } from '../../components/CopyButton.jsx';
import { API_CONFIG } from '../../constants/api.js';

export function SettingsPage() {
  const health = useSelector((state) => state.health);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="API &amp; Environment Configuration" subtitle="Client-side &amp; backend runtime settings">
          <dl className="divide-y divide-zinc-100 -my-1 text-xs">
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-zinc-500">Backend Base URL</dt>
              <dd className="flex items-center gap-1.5 min-w-0">
                <span className="font-mono text-zinc-800 truncate">{API_CONFIG.BASE_URL}</span>
                <CopyButton text={API_CONFIG.BASE_URL} label="Copy" />
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-zinc-500">Backend Service</dt>
              <dd className="font-mono text-zinc-800">{health.data?.service || '—'}</dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-zinc-500">Environment</dt>
              <dd className="font-mono text-zinc-800">{health.data?.environment || '—'}</dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-zinc-500">Persistence Adapter</dt>
              <dd>
                <StatusBadge value={health.data?.persistenceAdapter || 'local-memory-fallback'} />
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-zinc-500">Authentication</dt>
              <dd className="text-zinc-600">Not configured (local session)</dd>
            </div>
          </dl>
        </Card>

        <Card title="Infrastructure &amp; AI Subsystems" subtitle="Reported by GET /v1/health">
          <dl className="divide-y divide-zinc-100 -my-1 text-xs">
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-zinc-500">AWS Infrastructure</dt>
              <dd><StatusBadge value={health.data?.awsStatus || 'aws-not-configured'} /></dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-zinc-500">SQS Log Queue</dt>
              <dd><StatusBadge value={health.data?.subsystems?.sqsLogQueue} /></dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-zinc-500">DynamoDB Heartbeats</dt>
              <dd><StatusBadge value={health.data?.subsystems?.dynamoHeartbeats} /></dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-zinc-500">S3 Evidence Bucket</dt>
              <dd><StatusBadge value={health.data?.subsystems?.s3EvidenceBucket} /></dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-zinc-500">Local Ollama</dt>
              <dd><StatusBadge value={health.data?.subsystems?.ollama?.status} /></dd>
            </div>
          </dl>
        </Card>
      </div>
    </div>
  );
}
