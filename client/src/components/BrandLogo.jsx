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
        className={`shrink-0 overflow-hidden bg-[#4B3957] border border-[#5D486B]/70 shadow-xs flex items-center justify-center ${boxClass}`}
      >
        <img
          src="/logo.png"
          alt="Bug_DejaVu logo"
          className="h-full w-full object-contain"
        />
      </div>
      {showText && (
        <div className="min-w-0 truncate">
          <div className="text-sm font-semibold tracking-tight text-zinc-900 truncate leading-tight">
            Bug_DejaVu
          </div>
          <div className="text-[11px] font-medium text-zinc-500 leading-tight mt-0.5">
            Observability
          </div>
        </div>
      )}
    </div>
  );
}
