const SUCCESS_BADGE =
  'bg-[var(--bdv-badge-success-bg)] text-[var(--bdv-badge-success-text)] border-[var(--bdv-badge-success-border)]';
const ACCENT_BADGE =
  'bg-[var(--bdv-badge-accent-bg)] text-[var(--bdv-badge-accent-text)] border-[var(--bdv-badge-accent-border)]';
const INFO_BADGE =
  'bg-[var(--bdv-badge-info-bg)] text-[var(--bdv-badge-info-text)] border-[var(--bdv-badge-info-border)]';
const WARNING_BADGE =
  'bg-[var(--bdv-badge-warning-bg)] text-[var(--bdv-badge-warning-text)] border-[var(--bdv-badge-warning-border)]';
const ERROR_BADGE =
  'bg-[var(--bdv-badge-error-bg)] text-[var(--bdv-badge-error-text)] border-[var(--bdv-badge-error-border)]';
const CRITICAL_BADGE =
  'bg-[var(--bdv-badge-critical-bg)] text-[var(--bdv-badge-critical-text)] border-[var(--bdv-badge-critical-border)]';
const NEUTRAL_BADGE =
  'bg-[var(--bdv-badge-neutral-bg)] text-[var(--bdv-badge-neutral-text)] border-[var(--bdv-badge-neutral-border)]';

const VARIANT_CLASSES = {
  ok: SUCCESS_BADGE,
  healthy: SUCCESS_BADGE,
  connected: SUCCESS_BADGE,
  available: SUCCESS_BADGE,
  online: SUCCESS_BADGE,
  enabled: SUCCESS_BADGE,
  resolved: SUCCESS_BADGE,
  sqlite: SUCCESS_BADGE,
  'sqlite+filesystem': SUCCESS_BADGE,
  'sqlite-local-queue': SUCCESS_BADGE,
  'local-filesystem': SUCCESS_BADGE,
  analyzed: ACCENT_BADGE,
  completed: ACCENT_BADGE,
  investigating: ACCENT_BADGE,
  configured: INFO_BADGE,
  'aws-configured': INFO_BADGE,
  'aws-sdk-v3': INFO_BADGE,
  info: INFO_BADGE,
  queued: WARNING_BADGE,
  warn: WARNING_BADGE,
  warning: WARNING_BADGE,
  degraded: WARNING_BADGE,
  local_mode: WARNING_BADGE,
  'local-mode': WARNING_BADGE,
  'local-fallback': WARNING_BADGE,
  'local-memory-fallback': WARNING_BADGE,
  open: ERROR_BADGE,
  error: ERROR_BADGE,
  failed: ERROR_BADGE,
  disconnected: ERROR_BADGE,
  unavailable: ERROR_BADGE,
  offline: ERROR_BADGE,
  fatal: CRITICAL_BADGE,
  critical: CRITICAL_BADGE,
  debug: NEUTRAL_BADGE,
  disabled: NEUTRAL_BADGE,
  'aws-not-configured': NEUTRAL_BADGE,
  'not configured': NEUTRAL_BADGE,
  not_configured: NEUTRAL_BADGE,
  'coming soon': NEUTRAL_BADGE
};

export function StatusBadge({ value, label }) {
  const rawDisplay = label || value || 'unknown';
  const display = typeof rawDisplay === 'string' ? rawDisplay.replace(/_/g, ' ') : rawDisplay;
  const key = String(value || 'unknown').toLowerCase();
  const classes = VARIANT_CLASSES[key] || NEUTRAL_BADGE;

  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium capitalize whitespace-nowrap ${classes}`}
    >
      {display}
    </span>
  );
}
