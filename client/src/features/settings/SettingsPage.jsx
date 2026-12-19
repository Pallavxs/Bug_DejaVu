import { useSelector } from 'react-redux';
import { Card } from '../../components/Card.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { CopyButton } from '../../components/CopyButton.jsx';
import { THEME_OPTIONS, ThemeIcon } from '../../components/ThemeToggle.jsx';
import { useTheme } from '../../context/ThemeContext.jsx';
import { API_CONFIG } from '../../constants/api.js';

export function SettingsPage() {
  const health = useSelector((state) => state.health);
  const { mode, resolvedTheme, setMode } = useTheme();

  return (
    <div className="space-y-6">
      <Card
        title="Appearance"
        subtitle="Choose how Bug_DejaVu looks on this device"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-[var(--bdv-text)]">Theme</div>
            <p className="mt-0.5 text-xs text-[var(--bdv-text-muted)]">
              {mode === 'system'
                ? `Following system preference (currently ${resolvedTheme})`
                : `Using ${mode} theme`}
            </p>
          </div>
          <div
            role="radiogroup"
            aria-label="Theme"
            className="inline-flex rounded-lg border border-[var(--bdv-border)] bg-[var(--bdv-surface-muted)] p-1 gap-1"
          >
            {THEME_OPTIONS.map((option) => {
              const active = mode === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setMode(option.value)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bdv-accent)] transition-colors ${
                    active
                      ? 'bg-[var(--bdv-surface)] text-[var(--bdv-accent-text)] border border-[var(--bdv-accent-border)] shadow-[var(--bdv-shadow-card)]'
                      : 'border border-transparent text-[var(--bdv-text-muted)] hover:text-[var(--bdv-text)] hover:bg-[var(--bdv-surface-hover)]'
                  }`}
                >
                  <ThemeIcon mode={option.value} className="h-3.5 w-3.5" />
                  <span>{option.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="API &amp; Environment Configuration" subtitle="Client-side &amp; backend runtime settings">
          <dl className="divide-y divide-[var(--bdv-border-subtle)] -my-1 text-xs">
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-[var(--bdv-text-muted)]">Backend Base URL</dt>
              <dd className="flex items-center gap-1.5 min-w-0">
                <span className="font-mono text-[var(--bdv-text)] truncate">{API_CONFIG.BASE_URL}</span>
                <CopyButton text={API_CONFIG.BASE_URL} label="Copy" />
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-[var(--bdv-text-muted)]">Backend Service</dt>
              <dd className="font-mono text-[var(--bdv-text)]">{health.data?.service || '—'}</dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-[var(--bdv-text-muted)]">Environment</dt>
              <dd className="font-mono text-[var(--bdv-text)]">{health.data?.environment || '—'}</dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-[var(--bdv-text-muted)]">Persistence Adapter</dt>
              <dd>
                <StatusBadge value={health.data?.persistenceAdapter || 'local-memory-fallback'} />
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-[var(--bdv-text-muted)]">Authentication</dt>
              <dd className="text-[var(--bdv-text-secondary)]">Not configured (local session)</dd>
            </div>
          </dl>
        </Card>

        <Card title="Infrastructure &amp; AI Subsystems" subtitle="Reported by GET /v1/health">
          <dl className="divide-y divide-[var(--bdv-border-subtle)] -my-1 text-xs">
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-[var(--bdv-text-muted)]">AWS Infrastructure</dt>
              <dd><StatusBadge value={health.data?.awsStatus || 'aws-not-configured'} /></dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-[var(--bdv-text-muted)]">SQS Log Queue</dt>
              <dd><StatusBadge value={health.data?.subsystems?.sqsLogQueue} /></dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-[var(--bdv-text-muted)]">DynamoDB Heartbeats</dt>
              <dd><StatusBadge value={health.data?.subsystems?.dynamoHeartbeats} /></dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-[var(--bdv-text-muted)]">S3 Evidence Bucket</dt>
              <dd><StatusBadge value={health.data?.subsystems?.s3EvidenceBucket} /></dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <dt className="text-[var(--bdv-text-muted)]">Local Ollama</dt>
              <dd><StatusBadge value={health.data?.subsystems?.ollama?.status} /></dd>
            </div>
          </dl>
        </Card>
      </div>
    </div>
  );
}
