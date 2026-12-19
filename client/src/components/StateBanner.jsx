import { BrandLogo } from './BrandLogo.jsx';

export function StateBanner({ type = 'info', title, message, action }) {
  const styles = {
    error: 'border-rose-200/90 bg-rose-50/70 text-rose-900',
    warning: 'border-amber-200/90 bg-amber-50/70 text-amber-900',
    empty: 'border-zinc-200/90 bg-white text-zinc-700 shadow-[0_1px_2px_rgba(24,24,27,0.03)]',
    info: 'border-zinc-200/90 bg-[#F5F4F0] text-zinc-700'
  }[type] || 'border-zinc-200/90 bg-zinc-50 text-zinc-700';

  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3.5 ${styles}`}>
      <div className="flex items-center gap-3 min-w-0">
        {type === 'empty' && <BrandLogo size="sm" />}
        <div className="min-w-0">
          {title && <div className="text-xs font-semibold tracking-tight">{title}</div>}
          {message && <p className="mt-0.5 text-xs opacity-85 leading-relaxed">{message}</p>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
