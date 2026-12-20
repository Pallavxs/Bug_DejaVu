export function Card({ title, subtitle, action, children, className = '', noPadding = false }) {
  return (
    <section
      className={`rounded-xl border border-[var(--bdv-border)] bg-[var(--bdv-surface)] shadow-[var(--bdv-shadow-card)] ${
        noPadding ? 'overflow-hidden' : 'p-5'
      } ${className}`}
    >
      {(title || action) && (
        <div
          className={`shrink-0 flex items-start justify-between gap-4 ${
            noPadding ? 'border-b border-[var(--bdv-border-subtle)] px-5 py-3.5' : 'mb-4'
          }`}
        >
          <div className="min-w-0">
            {title && (
              <h2 className="text-sm font-semibold text-[var(--bdv-text)] tracking-tight">{title}</h2>
            )}
            {subtitle && (
              <p className="mt-0.5 text-xs text-[var(--bdv-text-muted)] truncate">{subtitle}</p>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
