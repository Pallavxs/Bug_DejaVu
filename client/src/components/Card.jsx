export function Card({ title, subtitle, action, children, className = '', noPadding = false }) {
  return (
    <section
      className={`rounded-xl border border-zinc-200/90 bg-white shadow-[0_1px_2px_rgba(24,24,27,0.03)] ${
        noPadding ? 'overflow-hidden' : 'p-5'
      } ${className}`}
    >
      {(title || action) && (
        <div
          className={`flex items-start justify-between gap-4 ${
            noPadding ? 'border-b border-zinc-100 px-5 py-3.5' : 'mb-4'
          }`}
        >
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold text-zinc-900 tracking-tight">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-zinc-500 truncate">{subtitle}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
