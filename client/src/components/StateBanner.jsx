export function StateBanner({ type = 'info', title, message, action }) {
  const styles = {
    error: 'border-rose-200 bg-rose-50 text-rose-800',
    warning: 'border-amber-200 bg-amber-50 text-amber-800',
    empty: 'border-zinc-200 bg-white text-zinc-700',
    info: 'border-zinc-200 bg-zinc-50 text-zinc-700'
  }[type] || 'border-zinc-200 bg-zinc-50 text-zinc-700';

  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 ${styles}`}>
      <div>
        {title && <div className="text-sm font-medium">{title}</div>}
        {message && <p className="mt-0.5 text-xs opacity-90">{message}</p>}
      </div>
      {action}
    </div>
  );
}
