import { useEffect, useRef, useState } from 'react';
import { useTheme } from '../context/ThemeContext.jsx';

export const THEME_OPTIONS = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' }
];

export function ThemeIcon({ mode, className = 'h-3.5 w-3.5' }) {
  const common = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: '1.75',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    className,
    'aria-hidden': 'true'
  };

  if (mode === 'light') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
      </svg>
    );
  }

  if (mode === 'dark') {
    return (
      <svg {...common}>
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
      </svg>
    );
  }

  return (
    <svg {...common}>
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </svg>
  );
}

export function ThemeToggle() {
  const { mode, resolvedTheme, setMode } = useTheme();
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);
  const triggerRef = useRef(null);
  const itemRefs = useRef([]);

  useEffect(() => {
    if (!open) return undefined;

    function handlePointerDown(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  function openMenuAndFocus(index) {
    setOpen(true);
    requestAnimationFrame(() => {
      itemRefs.current[index]?.focus();
    });
  }

  function handleTriggerKeyDown(event) {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      if (!open) {
        event.preventDefault();
        const activeIndex = Math.max(
          0,
          THEME_OPTIONS.findIndex((o) => o.value === mode)
        );
        openMenuAndFocus(activeIndex);
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      openMenuAndFocus(THEME_OPTIONS.length - 1);
    }
  }

  function handleItemKeyDown(event, index) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      itemRefs.current[(index + 1) % THEME_OPTIONS.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      itemRefs.current[(index - 1 + THEME_OPTIONS.length) % THEME_OPTIONS.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      itemRefs.current[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      itemRefs.current[THEME_OPTIONS.length - 1]?.focus();
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  }

  function handleSelect(value) {
    setMode(value);
    setOpen(false);
    triggerRef.current?.focus();
  }

  const currentLabel = THEME_OPTIONS.find((o) => o.value === mode)?.label || 'System';

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        aria-label={`Theme: ${currentLabel}. Switch theme`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`Theme: ${currentLabel}${mode === 'system' ? ` (${resolvedTheme})` : ''}`}
        className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--bdv-border)] bg-[var(--bdv-surface)] text-[var(--bdv-text-secondary)] hover:bg-[var(--bdv-surface-hover)] hover:text-[var(--bdv-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bdv-accent)] cursor-pointer transition-colors"
      >
        <ThemeIcon mode={mode} className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Theme options"
          className="absolute right-0 mt-1.5 w-36 rounded-xl border border-[var(--bdv-border)] bg-[var(--bdv-surface)] p-1 shadow-[var(--bdv-shadow-menu)] z-50"
        >
          {THEME_OPTIONS.map((option, index) => {
            const active = mode === option.value;
            return (
              <button
                key={option.value}
                ref={(el) => {
                  itemRefs.current[index] = el;
                }}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => handleSelect(option.value)}
                onKeyDown={(e) => handleItemKeyDown(e, index)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--bdv-accent)] transition-colors ${
                  active
                    ? 'bg-[var(--bdv-nav-active-bg)] text-[var(--bdv-nav-active-text)]'
                    : 'text-[var(--bdv-text-secondary)] hover:bg-[var(--bdv-surface-hover)] hover:text-[var(--bdv-text)]'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <ThemeIcon mode={option.value} className="h-3.5 w-3.5 shrink-0" />
                  <span>{option.label}</span>
                </span>
                {active && (
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.25"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-3 w-3 shrink-0"
                    aria-hidden="true"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
