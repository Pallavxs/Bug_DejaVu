const VARIANT_CLASSES = {
  ok: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  healthy: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  connected: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  available: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  resolved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  analyzed: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  completed: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  configured: 'bg-sky-50 text-sky-700 border-sky-200',
  'aws-configured': 'bg-sky-50 text-sky-700 border-sky-200',
  'aws-sdk-v3': 'bg-sky-50 text-sky-700 border-sky-200',
  'aws-not-configured': 'bg-zinc-100 text-zinc-600 border-zinc-200',
  'sqlite+filesystem': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  sqlite: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  'sqlite-local-queue': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  'local-filesystem': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  investigating: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  queued: 'bg-amber-50 text-amber-700 border-amber-200',
  warn: 'bg-amber-50 text-amber-700 border-amber-200',
  degraded: 'bg-amber-50 text-amber-700 border-amber-200',
  'local-fallback': 'bg-amber-50 text-amber-700 border-amber-200',
  'local-memory-fallback': 'bg-amber-50 text-amber-700 border-amber-200',
  open: 'bg-rose-50 text-rose-700 border-rose-200',
  error: 'bg-rose-50 text-rose-700 border-rose-200',
  fatal: 'bg-rose-100 text-rose-800 border-rose-300',
  failed: 'bg-rose-50 text-rose-700 border-rose-200',
  disconnected: 'bg-rose-50 text-rose-700 border-rose-200',
  unavailable: 'bg-rose-50 text-rose-700 border-rose-200',
  info: 'bg-sky-50 text-sky-700 border-sky-200',
  debug: 'bg-zinc-100 text-zinc-600 border-zinc-200',
  disabled: 'bg-zinc-100 text-zinc-600 border-zinc-200',
  'not configured': 'bg-zinc-100 text-zinc-600 border-zinc-200',
  'coming soon': 'bg-zinc-100 text-zinc-600 border-zinc-200'
};

export function StatusBadge({ value, label }) {
  const display = label || value || 'unknown';
  const key = String(value || 'unknown').toLowerCase();
  const classes = VARIANT_CLASSES[key] || 'bg-zinc-100 text-zinc-700 border-zinc-200';

  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium capitalize ${classes}`}
    >
      {display}
    </span>
  );
}
