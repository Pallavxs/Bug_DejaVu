import { useSelector } from 'react-redux';
import { Card } from '../../components/Card.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { API_CONFIG } from '../../constants/api.js';

export function SettingsPage() {
  const health = useSelector((state) => state.health);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="API &amp; Environment Configuration" subtitle="Client-side runtime settings">
          <dl className="space-y-2.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-zinc-500">Backend Base URL</dt>
              <dd className="font-mono text-zinc-800">{API_CONFIG.BASE_URL}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-zinc-500">Backend Service</dt>
              <dd className="font-mono text-zinc-800">{health.data?.service || '—'}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-zinc-500">Environment</dt>
              <dd className="font-mono text-zinc-800">{health.data?.environment || '—'}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-zinc-500">Authentication</dt>
              <dd className="text-zinc-600">Not configured (local session)</dd>
            </div>
          </dl>
        </Card>

        <Card title="Backend Subsystems" subtitle="Reported by GET /v1/health">
          <dl className="space-y-2.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-zinc-500">SQS Log Queue</dt>
              <dd><StatusBadge value={health.data?.subsystems?.sqsLogQueue} /></dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-zinc-500">DynamoDB Heartbeats</dt>
              <dd><StatusBadge value={health.data?.subsystems?.dynamoHeartbeats} /></dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-zinc-500">S3 Evidence Bucket</dt>
              <dd><StatusBadge value={health.data?.subsystems?.s3EvidenceBucket} /></dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-zinc-500">Ollama (Optional)</dt>
              <dd><StatusBadge value={health.data?.subsystems?.ollama?.status} /></dd>
            </div>
          </dl>
        </Card>
      </div>
    </div>
  );
}
