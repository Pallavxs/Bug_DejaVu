const SIZE_CLASSES = {
  sm: 'h-8 w-8 p-0.5 rounded-lg',
  md: 'h-10 w-10 p-0.5 rounded-lg',
  lg: 'h-12 w-12 p-1 rounded-xl'
};

export function BrandLogo({ size = 'md', showText = false, className = '' }) {
  const boxClass = SIZE_CLASSES[size] || SIZE_CLASSES.md;

  return (
    <div className={`inline-flex items-center gap-2.5 min-w-0 ${className}`}>
      <div
        className={`shrink-0 overflow-hidden bg-[var(--bdv-logo-bg)] border border-[var(--bdv-logo-border)] shadow-[var(--bdv-shadow-card)] flex items-center justify-center ${boxClass}`}
      >
        <img
          src="/logo.png"
          alt="Bug_DejaVu logo"
          className="h-full w-full object-contain"
        />
      </div>
      {showText && (
        <div className="min-w-0 truncate">
          <div className="text-sm font-semibold tracking-tight text-[var(--bdv-text)] truncate leading-tight">
            Bug_DejaVu
          </div>
          <div className="text-[11px] font-medium text-[var(--bdv-text-muted)] leading-tight mt-0.5">
            Observability
          </div>
        </div>
      )}
    </div>
  );
}
