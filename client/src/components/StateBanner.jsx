import { BrandLogo } from './BrandLogo.jsx';

export function StateBanner({ type = 'info', title, message, action }) {
  const styles =
    {
      error:
        'border-[var(--bdv-banner-error-border)] bg-[var(--bdv-banner-error-bg)] text-[var(--bdv-banner-error-text)]',
      warning:
        'border-[var(--bdv-banner-warning-border)] bg-[var(--bdv-banner-warning-bg)] text-[var(--bdv-banner-warning-text)]',
      empty:
        'border-[var(--bdv-banner-empty-border)] bg-[var(--bdv-banner-empty-bg)] text-[var(--bdv-banner-empty-text)] shadow-[var(--bdv-shadow-card)]',
      info:
        'border-[var(--bdv-banner-info-border)] bg-[var(--bdv-banner-info-bg)] text-[var(--bdv-banner-info-text)]'
    }[type] ||
    'border-[var(--bdv-banner-info-border)] bg-[var(--bdv-banner-info-bg)] text-[var(--bdv-banner-info-text)]';

  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3.5 ${styles}`}>
      <div className="flex items-center gap-3 min-w-0">
        {type === 'empty' && <BrandLogo size="sm" />}
        <div className="min-w-0">
          {title && <div className="text-xs font-semibold tracking-tight">{title}</div>}
          {message && <p className="mt-0.5 text-xs opacity-90 leading-relaxed">{message}</p>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
