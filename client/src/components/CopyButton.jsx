import { useState } from 'react';

export function CopyButton({ text, label = 'Copy', className = '' }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy(e) {
    e?.stopPropagation();
    if (!text) return;
    try {
      await navigator.clipboard?.writeText(String(text));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable in non-secure / headless contexts
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={copied ? 'Copied' : `Copy ${label}`}
      aria-label={copied ? 'Copied' : `Copy ${label}`}
      className={`inline-flex items-center gap-1 rounded-md border border-[var(--bdv-border)] bg-[var(--bdv-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--bdv-text-muted)] hover:bg-[var(--bdv-surface-hover)] hover:text-[var(--bdv-text)] transition-colors cursor-pointer ${className}`}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}
