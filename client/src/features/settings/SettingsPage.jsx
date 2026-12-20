import { useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Card } from '../../components/Card.jsx';
import { CopyButton } from '../../components/CopyButton.jsx';
import { StateBanner } from '../../components/StateBanner.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { THEME_OPTIONS, ThemeIcon } from '../../components/ThemeToggle.jsx';
import { API_CONFIG } from '../../constants/api.js';
import { useTheme } from '../../context/ThemeContext.jsx';
import {
  formatBytes,
  formatDuration,
  formatLatency,
  formatRelativeTime,
  formatTimestamp
} from '../../utils/formatters.js';
import { loadSystemHealth } from '../health/healthSlice.js';

function SectionIcon({ kind, className = 'h-4 w-4 text-[var(--bdv-accent-text)]' }) {
  const props = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: '1.75',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    className,
    'aria-hidden': 'true'
  };

  switch (kind) {
    case 'theme':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
        </svg>
      );
    case 'api':
      return (
        <svg {...props}>
          <rect x="2" y="4" width="20" height="7" rx="2" />
          <rect x="2" y="13" width="20" height="7" rx="2" />
          <line x1="6" y1="7.5" x2="6.01" y2="7.5" />
          <line x1="6" y1="16.5" x2="6.01" y2="16.5" />
        </svg>
      );
    case 'infra':
      return (
        <svg {...props}>
          <ellipse cx="12" cy="5" rx="8" ry="3" />
          <path d="M4 5v6c0 1.66 3.58 3 8 3s8-1.34 8-3V5" />
          <path d="M4 11v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6" />
        </svg>
      );
    case 'system':
      return (
        <svg {...props}>
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <rect x="9" y="9" width="6" height="6" />
          <path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3" />
        </svg>
      );
    case 'logs':
      return (
        <svg {...props}>
          <path d="M4 6h16M4 12h16M4 18h10" />
        </svg>
      );
    case 'ai':
    default:
      return (
        <svg {...props}>
          <path d="M12 2a4 4 0 0 1 4 4v2h2a2 2 0 0 1 2 2v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4v-6a2 2 0 0 1 2-2h2V6a4 4 0 0 1 4-4z" />
          <line x1="9" y1="13" x2="9.01" y2="13" />
          <line x1="15" y1="13" x2="15.01" y2="13" />
        </svg>
      );
  }
}

function StatusDot({ healthStatus }) {
  const s = String(healthStatus || '').toLowerCase();
  let colorClass = 'bg-zinc-400';
  if (s === 'healthy' || s === 'ok' || s === 'available' || s === 'connected') {
    colorClass = 'bg-emerald-400';
  } else if (s === 'degraded' || s === 'local_mode' || s === 'configured') {
    colorClass = 'bg-amber-400';
  } else if (s === 'unavailable' || s === 'disconnected' || s === 'failed') {
    colorClass = 'bg-rose-400';
  }
  return <span className={`inline-block h-2 w-2 rounded-full shrink-0 ${colorClass}`} aria-hidden="true" />;
}

function KeyValueRow({ label, children }) {
  return (
    <div className="py-2.5 flex items-center justify-between gap-3">
      <dt className="text-[var(--bdv-text-muted)] shrink-0">{label}</dt>
      <dd className="flex items-center gap-1.5 min-w-0 text-right justify-end">{children}</dd>
    </div>
  );
}

function LoadingSkeletonGrid() {
  return (
    <div className="grid gap-4 md:grid-cols-2" aria-label="Loading infrastructure status">
      {[1, 2, 3, 4].map((idx) => (
        <div
          key={idx}
          className="rounded-xl border border-[var(--bdv-border)] bg-[var(--bdv-surface)] p-5 space-y-3 animate-pulse"
        >
          <div className="h-4 w-40 rounded bg-[var(--bdv-surface-muted)]" />
          <div className="h-3 w-56 rounded bg-[var(--bdv-surface-muted)]" />
          <div className="space-y-2 pt-2">
            <div className="h-3 w-full rounded bg-[var(--bdv-surface-muted)]" />
            <div className="h-3 w-5/6 rounded bg-[var(--bdv-surface-muted)]" />
            <div className="h-3 w-4/6 rounded bg-[var(--bdv-surface-muted)]" />
          </div>
        </div>
      ))}
    </div>
  );
}

const ORDERED_SERVICE_KEYS = [
  'aws',
  'sqsLogQueue',
  'dynamoHeartbeats',
  's3EvidenceBucket',
  'database',
  'ollama',
  'gemini',
  'deepseek',
  'redis',
  'mongodb'
];

function buildFallbackServices(data) {
  if (!data) return [];
  if (data.services && typeof data.services === 'object') {
    const known = ORDERED_SERVICE_KEYS.map((key) => data.services[key]).filter(Boolean);
    const extras = Object.entries(data.services)
      .filter(([key]) => !ORDERED_SERVICE_KEYS.includes(key))
      .map(([, val]) => val)
      .filter(Boolean);
    return [...known, ...extras];
  }

  // Honest fallback when talking to an older minimal /v1/health response
  const sub = data.subsystems || {};
  const ts = data.timestamp || null;
  return [
    {
      id: 'aws',
      name: 'AWS Infrastructure',
      connectionStatus: data.awsStatus || 'not_configured',
      healthStatus: data.awsStatus === 'aws-configured' ? 'configured' : 'not_configured',
      statusLabel: data.awsStatus || 'not configured',
      checkedAt: ts,
      responseTimeMs: null,
      error: null
    },
    {
      id: 'sqsLogQueue',
      name: 'SQS Log Queue',
      connectionStatus: sub.sqsLogQueue || 'unavailable',
      healthStatus: sub.sqsLogQueue || 'unavailable',
      statusLabel: sub.sqsLogQueue || 'unavailable',
      checkedAt: ts,
      responseTimeMs: null,
      error: null
    },
    {
      id: 'dynamoHeartbeats',
      name: 'DynamoDB Heartbeats',
      connectionStatus: sub.dynamoHeartbeats || 'unavailable',
      healthStatus: sub.dynamoHeartbeats || 'unavailable',
      statusLabel: sub.dynamoHeartbeats || 'unavailable',
      checkedAt: ts,
      responseTimeMs: null,
      error: null
    },
    {
      id: 's3EvidenceBucket',
      name: 'S3 Evidence Bucket',
      connectionStatus: sub.s3EvidenceBucket || 'unavailable',
      healthStatus: sub.s3EvidenceBucket || 'unavailable',
      statusLabel: sub.s3EvidenceBucket || 'unavailable',
      checkedAt: ts,
      responseTimeMs: null,
      error: null
    },
    {
      id: 'ollama',
      name: 'Local Ollama',
      connectionStatus: sub.ollama?.status || 'unavailable',
      healthStatus: sub.ollama?.status || 'unavailable',
      statusLabel: sub.ollama?.status || 'unavailable',
      checkedAt: ts,
      responseTimeMs: sub.ollama?.responseTimeMs ?? null,
      error: sub.ollama?.error || null,
      details: sub.ollama?.model ? { model: sub.ollama.model } : {}
    }
  ];
}

export function SettingsPage() {
  const dispatch = useDispatch();
  const health = useSelector((state) => state.health);
  const { mode, resolvedTheme, setMode } = useTheme();

  useEffect(() => {
    dispatch(loadSystemHealth({ deep: true }));
  }, [dispatch]);

  const { data, status, refreshing, error, lastCheckedAt, clientLatencyMs } = health;
  const isInitialLoading = status === 'loading' && !data;
  const isApiConnected = Boolean(data) && status !== 'failed';
  const healthEndpointUrl = `${API_CONFIG.BASE_URL}/v1/health`;
  const servicesList = buildFallbackServices(data);

  const authInfo = data?.configuration?.authentication;
  const authLabel = !data
    ? 'Unavailable'
    : !authInfo
      ? 'Not reported'
      : authInfo.userAuthRequired
        ? 'Cognito JWT Enabled'
        : 'Disabled (Local Session)';

  const dbService = data?.services?.database;
  const dbStatusValue = !data
    ? 'unavailable'
    : dbService?.statusLabel || dbService?.connectionStatus || data?.persistenceAdapter || 'unavailable';

  const systemInfo = data?.system;
  const loggingInfo = data?.logging;
  const aiInfo = data?.ai;
  const ollamaInfo = aiInfo?.ollama || data?.subsystems?.ollama;

  return (
    <div className="space-y-6">
      {/* Top Toolbar: Real Timestamp + Refresh All */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--bdv-border)] bg-[var(--bdv-surface)] px-5 py-4 shadow-[var(--bdv-shadow-card)]">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-[var(--bdv-text)] tracking-tight">
              Infrastructure &amp; Runtime Configuration
            </h2>
            <StatusBadge
              value={isApiConnected ? data?.status || 'ok' : status === 'loading' ? 'loading' : 'unavailable'}
              label={isApiConnected ? `API ${data?.status || 'ok'}` : status === 'loading' ? 'Checking' : 'API Unreachable'}
            />
          </div>
          <p className="text-xs text-[var(--bdv-text-muted)]">
            Live diagnostics from <code className="font-mono text-[var(--bdv-accent-text)]">GET /v1/health</code> ·{' '}
            Last updated:{' '}
            <span className="text-[var(--bdv-text-secondary)] tabular-nums">
              {lastCheckedAt ? `${formatTimestamp(lastCheckedAt)} (${formatRelativeTime(lastCheckedAt)})` : 'Checking...'}
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => dispatch(loadSystemHealth({ deep: true }))}
          disabled={refreshing || isInitialLoading}
          className="inline-flex items-center gap-2 rounded-lg bg-[var(--bdv-accent)] px-3.5 py-2 text-xs font-medium text-[var(--bdv-accent-contrast)] hover:bg-[var(--bdv-accent-hover)] disabled:opacity-60 cursor-pointer transition-colors"
        >
          <svg
            viewBox="0 0 24 24"
            className={`h-3.5 w-3.5 ${refreshing || isInitialLoading ? 'animate-spin' : ''}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <polyline points="21 3 21 9 15 9" />
          </svg>
          <span>{refreshing || isInitialLoading ? 'Refreshing...' : 'Refresh All'}</span>
        </button>
      </div>

      {error && (
        <StateBanner
          type="error"
          title="Backend Health Check Failed"
          message={error}
          action={
            <button
              type="button"
              onClick={() => dispatch(loadSystemHealth({ deep: true }))}
              className="rounded-lg border border-[var(--bdv-badge-error-border)] bg-[var(--bdv-surface)] px-3 py-1.5 text-xs font-medium text-[var(--bdv-text)] hover:bg-[var(--bdv-surface-hover)] cursor-pointer transition-colors"
            >
              Retry
            </button>
          }
        />
      )}

      {/* 1. Appearance Settings */}
      <Card
        title="Appearance"
        subtitle="Theme preference persisted in localStorage with smooth transitions across the entire app"
        action={<SectionIcon kind="theme" />}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-[var(--bdv-text)]">Color Theme</div>
            <p className="mt-0.5 text-xs text-[var(--bdv-text-muted)]">
              {mode === 'system'
                ? `Following OS preference (resolved to ${resolvedTheme})`
                : `Active theme: ${mode}`}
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

      {isInitialLoading ? (
        <LoadingSkeletonGrid />
      ) : (
        <>
          {/* 2. API & Environment Configuration + 4. System Information */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card
              title="API &amp; Environment Configuration"
              subtitle="Live runtime connection, authentication, and persistence configuration"
              action={<SectionIcon kind="api" />}
            >
              <dl className="divide-y divide-[var(--bdv-border-subtle)] -my-1 text-xs">
                <KeyValueRow label="Backend Base URL">
                  <span className="font-mono text-[var(--bdv-text)] truncate">{API_CONFIG.BASE_URL}</span>
                  <CopyButton text={API_CONFIG.BASE_URL} label="Copy" />
                </KeyValueRow>
                <KeyValueRow label="Health Endpoint">
                  <span className="font-mono text-[var(--bdv-text-secondary)] truncate">{healthEndpointUrl}</span>
                  <CopyButton text={healthEndpointUrl} label="Copy" />
                </KeyValueRow>
                <KeyValueRow label="Backend Service Name">
                  <span className="font-mono text-[var(--bdv-text)]">
                    {data?.configuration?.serviceName || data?.service || '—'}
                  </span>
                </KeyValueRow>
                <KeyValueRow label="Current Environment">
                  <span className="font-mono text-[var(--bdv-text)]">
                    {data?.configuration?.environment || data?.environment || '—'}
                  </span>
                </KeyValueRow>
                <KeyValueRow label="Server Status">
                  <StatusBadge value={isApiConnected ? data?.status || 'ok' : 'unavailable'} />
                </KeyValueRow>
                <KeyValueRow label="API Connection Status">
                  <StatusBadge
                    value={isApiConnected ? 'connected' : 'unavailable'}
                    label={isApiConnected ? 'Connected' : 'Disconnected'}
                  />
                  {clientLatencyMs !== null && (
                    <span className="font-mono text-[11px] text-[var(--bdv-text-muted)] tabular-nums">
                      {formatLatency(clientLatencyMs)}
                    </span>
                  )}
                </KeyValueRow>
                <KeyValueRow label="Database Connection Status">
                  <StatusBadge value={dbStatusValue} />
                  {dbService?.responseTimeMs !== null && dbService?.responseTimeMs !== undefined && (
                    <span className="font-mono text-[11px] text-[var(--bdv-text-muted)] tabular-nums">
                      {formatLatency(dbService.responseTimeMs)}
                    </span>
                  )}
                </KeyValueRow>
                <KeyValueRow label="Authentication Status">
                  <StatusBadge
                    value={authInfo?.userAuthRequired ? 'configured' : data ? 'disabled' : 'unavailable'}
                    label={authLabel}
                  />
                </KeyValueRow>
                <KeyValueRow label="Persistence Adapter">
                  <StatusBadge value={data?.persistenceAdapter || 'unavailable'} />
                </KeyValueRow>
              </dl>
            </Card>

            {/* System Information */}
            <Card
              title="System Information"
              subtitle="Backend process runtime, memory, CPU, and check telemetry"
              action={<SectionIcon kind="system" />}
            >
              <dl className="divide-y divide-[var(--bdv-border-subtle)] -my-1 text-xs">
                <KeyValueRow label="Application Version">
                  <span className="font-mono text-[var(--bdv-text)]">{systemInfo?.appVersion || '—'}</span>
                </KeyValueRow>
                <KeyValueRow label="Backend Version">
                  <span className="font-mono text-[var(--bdv-text)]">{systemInfo?.backendVersion || '—'}</span>
                </KeyValueRow>
                <KeyValueRow label="Node.js Version">
                  <span className="font-mono text-[var(--bdv-text)]">
                    {systemInfo?.nodeVersion ? `${systemInfo.nodeVersion} · ${systemInfo.platform || ''}` : '—'}
                  </span>
                </KeyValueRow>
                <KeyValueRow label="Server Uptime">
                  <span className="font-mono text-[var(--bdv-text)] tabular-nums">
                    {formatDuration(systemInfo?.uptimeSeconds)}
                  </span>
                </KeyValueRow>
                <KeyValueRow label="Memory Usage">
                  <span className="font-mono text-[var(--bdv-text)] tabular-nums">
                    {systemInfo?.memory
                      ? `Heap ${formatBytes(systemInfo.memory.heapUsedBytes)} / ${formatBytes(
                          systemInfo.memory.heapTotalBytes
                        )} · RSS ${formatBytes(systemInfo.memory.rssBytes)}`
                      : '—'}
                  </span>
                </KeyValueRow>
                <KeyValueRow label="CPU Usage">
                  <span className="font-mono text-[var(--bdv-text)] tabular-nums truncate">
                    {systemInfo?.cpu
                      ? `${systemInfo.cpu.cores} cores · User ${Math.round(
                          (systemInfo.cpu.processCpuUsage?.user || 0) / 1000
                        )} ms · Sys ${Math.round(
                          (systemInfo.cpu.processCpuUsage?.system || 0) / 1000
                        )} ms`
                      : '—'}
                  </span>
                </KeyValueRow>
                <KeyValueRow label="Last Health Check">
                  <span className="text-[var(--bdv-text-secondary)] tabular-nums">
                    {formatTimestamp(lastCheckedAt || data?.timestamp)}
                  </span>
                </KeyValueRow>
              </dl>
            </Card>
          </div>

          {/* 3. Infrastructure & AI Subsystems */}
          <Card
            title="Infrastructure &amp; AI Subsystems"
            subtitle="Live per-service connection probes, health status, latency, and error diagnostics"
            action={<SectionIcon kind="infra" />}
          >
            {servicesList.length === 0 ? (
              <p className="text-xs text-[var(--bdv-text-muted)]">
                Subsystem telemetry unavailable because the backend health endpoint could not be reached.
              </p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {servicesList.map((svc) => (
                  <div
                    key={svc.id || svc.name}
                    data-service-id={svc.id}
                    className="rounded-lg border border-[var(--bdv-border)] bg-[var(--bdv-surface-muted)] p-3.5 hover:border-[var(--bdv-accent-border)] transition-colors space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <StatusDot healthStatus={svc.healthStatus} />
                        <span className="text-xs font-semibold text-[var(--bdv-text)] truncate">
                          {svc.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <StatusBadge value={svc.connectionStatus || 'unavailable'} />
                        {svc.healthStatus && svc.healthStatus !== svc.connectionStatus && (
                          <StatusBadge value={svc.healthStatus} />
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div>
                        <span className="text-[var(--bdv-text-subtle)] block">Response Time</span>
                        <span className="font-mono text-[var(--bdv-text-secondary)] tabular-nums">
                          {formatLatency(svc.responseTimeMs)}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-[var(--bdv-text-subtle)] block">Last Checked</span>
                        <span className="text-[var(--bdv-text-secondary)] tabular-nums">
                          {formatTimestamp(svc.checkedAt || lastCheckedAt)}
                        </span>
                      </div>
                    </div>

                    {svc.details && Object.keys(svc.details).length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {Object.entries(svc.details)
                          .filter(([, val]) => val !== null && val !== undefined && val !== '')
                          .slice(0, 4)
                          .map(([k, val]) => (
                            <span
                              key={k}
                              className="rounded border border-[var(--bdv-border)] bg-[var(--bdv-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--bdv-text-muted)]"
                            >
                              {k}: {String(val)}
                            </span>
                          ))}
                      </div>
                    )}

                    {svc.error && (
                      <div className="rounded border border-[var(--bdv-badge-error-border)] bg-[var(--bdv-badge-error-bg)] px-2.5 py-1.5 text-[11px] text-[var(--bdv-badge-error-text)] break-words">
                        {svc.error}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* 4. Log Configuration & AI Configuration */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card
              title="Log Configuration"
              subtitle="Backend retention, payload limits, collector cadence, and storage utilization"
              action={<SectionIcon kind="logs" />}
            >
              <dl className="divide-y divide-[var(--bdv-border-subtle)] -my-1 text-xs">
                <KeyValueRow label="Default Log Level">
                  <StatusBadge value={loggingInfo?.defaultLogLevel || 'unavailable'} />
                </KeyValueRow>
                <KeyValueRow label="Log Retention">
                  <span className="font-mono text-[var(--bdv-text)] tabular-nums">
                    {loggingInfo?.retentionDays ? `${loggingInfo.retentionDays} days` : '—'}
                  </span>
                </KeyValueRow>
                <KeyValueRow label="Maximum Log Storage &amp; Limits">
                  <span className="font-mono text-[var(--bdv-text)] tabular-nums">
                    {loggingInfo
                      ? `Event ${formatBytes(loggingInfo.maxEventBytes)} · Msg ${formatBytes(
                          loggingInfo.maxMessageBytes
                        )} · Buffer ${loggingInfo.collectorMaxBufferSize}`
                      : '—'}
                  </span>
                </KeyValueRow>
                <KeyValueRow label="Current Storage Usage">
                  <span className="font-mono text-[var(--bdv-text-secondary)] tabular-nums">
                    {loggingInfo?.storageStats
                      ? `${loggingInfo.storageStats.totalLogs} logs (${formatBytes(
                          loggingInfo.storageStats.databaseSizeBytes
                        )} DB)`
                      : '—'}
                  </span>
                </KeyValueRow>
                <KeyValueRow label="Log Refresh Interval">
                  <span className="font-mono text-[var(--bdv-text-secondary)]">
                    {loggingInfo
                      ? `Live SSE (3s fallback) · Flush ${loggingInfo.collectorFlushIntervalMs}ms`
                      : '—'}
                  </span>
                </KeyValueRow>
              </dl>
            </Card>

            <Card
              title="AI Configuration"
              subtitle="Configured AI providers, active model availability, and investigation counts"
              action={<SectionIcon kind="ai" />}
            >
              <dl className="divide-y divide-[var(--bdv-border-subtle)] -my-1 text-xs">
                <KeyValueRow label="AI Provider">
                  <span className="font-mono text-[var(--bdv-text)]">
                    {aiInfo
                      ? aiInfo.fallbackProvider
                        ? `${aiInfo.primaryProvider} (fallback: ${aiInfo.fallbackProvider})`
                        : aiInfo.primaryProvider
                      : '—'}
                  </span>
                </KeyValueRow>
                <KeyValueRow label="Ollama Connection">
                  <StatusBadge value={ollamaInfo?.status || 'unavailable'} />
                  {ollamaInfo?.baseUrl && (
                    <>
                      <span className="font-mono text-[11px] text-[var(--bdv-text-muted)] truncate">
                        {ollamaInfo.baseUrl}
                      </span>
                      <CopyButton text={ollamaInfo.baseUrl} label="Copy" />
                    </>
                  )}
                </KeyValueRow>
                <KeyValueRow label="Active Model">
                  <span className="font-mono text-[var(--bdv-text)]">
                    {aiInfo?.activeModel || ollamaInfo?.model || '—'}
                  </span>
                </KeyValueRow>
                <KeyValueRow label="Model Availability">
                  <StatusBadge
                    value={
                      !ollamaInfo || ollamaInfo.status === 'disabled'
                        ? ollamaInfo?.status || 'unavailable'
                        : ollamaInfo.status === 'unavailable'
                          ? 'unavailable'
                          : ollamaInfo.modelAvailable
                            ? 'available'
                            : 'degraded'
                    }
                    label={
                      !ollamaInfo
                        ? 'Unavailable'
                        : ollamaInfo.status === 'disabled'
                          ? 'Disabled'
                          : ollamaInfo.status === 'unavailable'
                            ? 'Unavailable'
                            : ollamaInfo.modelAvailable
                              ? `Available (${ollamaInfo.installedModels?.length || 1} pulled)`
                              : 'Not Pulled'
                    }
                  />
                </KeyValueRow>
                <KeyValueRow label="AI Investigation Status">
                  <span className="font-mono text-[var(--bdv-text-secondary)] tabular-nums">
                    {aiInfo?.investigationStats
                      ? `${aiInfo.investigationStats.completed} completed · ${aiInfo.investigationStats.queued} queued · ${aiInfo.investigationStats.failed} failed`
                      : aiInfo
                        ? aiInfo.workerEnabledLocally
                          ? 'Worker Active'
                          : 'Worker Disabled'
                        : '—'}
                  </span>
                </KeyValueRow>
              </dl>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
