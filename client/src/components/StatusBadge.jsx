const VARIANT_CLASSES = {
  ok: 'bg-emerald-50/90 text-emerald-700 border-emerald-200/80',
  healthy: 'bg-emerald-50/90 text-emerald-700 border-emerald-200/80',
  connected: 'bg-emerald-50/90 text-emerald-700 border-emerald-200/80',
  available: 'bg-emerald-50/90 text-emerald-700 border-emerald-200/80',
  resolved: 'bg-emerald-50/90 text-emerald-700 border-emerald-200/80',
  sqlite: 'bg-emerald-50/90 text-emerald-700 border-emerald-200/80',
  'sqlite+filesystem': 'bg-emerald-50/90 text-emerald-700 border-emerald-200/80',
  'sqlite-local-queue': 'bg-emerald-50/90 text-emerald-700 border-emerald-200/80',
  'local-filesystem': 'bg-emerald-50/90 text-emerald-700 border-emerald-200/80',
  analyzed: 'bg-purple-50 text-purple-700 border-purple-200/90',
  completed: 'bg-purple-50 text-purple-700 border-purple-200/90',
  investigating: 'bg-purple-50 text-purple-700 border-purple-200/90',
  configured: 'bg-sky-50/90 text-sky-700 border-sky-200/80',
  'aws-configured': 'bg-sky-50/90 text-sky-700 border-sky-200/80',
  'aws-sdk-v3': 'bg-sky-50/90 text-sky-700 border-sky-200/80',
  info: 'bg-sky-50/90 text-sky-700 border-sky-200/80',
  queued: 'bg-amber-50/90 text-amber-800 border-amber-200/80',
  warn: 'bg-amber-50/90 text-amber-800 border-amber-200/80',
  warning: 'bg-amber-50/90 text-amber-800 border-amber-200/80',
  degraded: 'bg-amber-50/90 text-amber-800 border-amber-200/80',
  'local-fallback': 'bg-amber-50/90 text-amber-800 border-amber-200/80',
  'local-memory-fallback': 'bg-amber-50/90 text-amber-800 border-amber-200/80',
  open: 'bg-rose-50/90 text-rose-700 border-rose-200/80',
  error: 'bg-rose-50/90 text-rose-700 border-rose-200/80',
  failed: 'bg-rose-50/90 text-rose-700 border-rose-200/80',
  disconnected: 'bg-rose-50/90 text-rose-700 border-rose-200/80',
  unavailable: 'bg-rose-50/90 text-rose-700 border-rose-200/80',
  fatal: 'bg-red-100/90 text-red-900 border-red-300',
  critical: 'bg-red-100/90 text-red-900 border-red-300',
  debug: 'bg-zinc-100 text-zinc-600 border-zinc-200',
  disabled: 'bg-zinc-100 text-zinc-600 border-zinc-200',
  'aws-not-configured': 'bg-zinc-100 text-zinc-600 border-zinc-200',
  'not configured': 'bg-zinc-100 text-zinc-600 border-zinc-200',
  'coming soon': 'bg-zinc-100 text-zinc-600 border-zinc-200'
};

export function StatusBadge({ value, label }) {
  const display = label || value || 'unknown';
  const key = String(value || 'unknown').toLowerCase();
  const classes = VARIANT_CLASSES[key] || 'bg-zinc-100 text-zinc-700 border-zinc-200';

  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium capitalize whitespace-nowrap ${classes}`}
    >
      {display}
    </span>
  );
}
