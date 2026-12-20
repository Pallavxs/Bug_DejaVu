const SOURCE_STYLES = {
  docker: {
    label: 'Docker',
    classes:
      'bg-[var(--bdv-source-docker-bg)] text-[var(--bdv-source-docker-text)] border-[var(--bdv-source-docker-border)]'
  },
  railway: {
    label: 'Railway',
    classes:
      'bg-[var(--bdv-source-railway-bg)] text-[var(--bdv-source-railway-text)] border-[var(--bdv-source-railway-border)]'
  },
  cloudwatch: {
    label: 'CloudWatch',
    classes:
      'bg-[var(--bdv-source-cloudwatch-bg)] text-[var(--bdv-source-cloudwatch-text)] border-[var(--bdv-source-cloudwatch-border)]'
  }
};

function SourceIcon({ source }) {
  if (source === 'docker') {
    return (
      <svg viewBox="0 0 24 24" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <rect x="3" y="10" width="4" height="4" rx="0.5" />
        <rect x="8" y="10" width="4" height="4" rx="0.5" />
        <rect x="13" y="10" width="4" height="4" rx="0.5" />
        <rect x="8" y="5" width="4" height="4" rx="0.5" />
        <path d="M2 15h17c1.5 0 2.5-1 3-2.5-.9-.4-1.8-.4-2.5 0-.4-1.3-1.2-2-2.5-2.5" />
        <path d="M2 15c.5 3.5 3.5 5 8 5 5.5 0 9-2.2 10.5-5" />
      </svg>
    );
  }
  if (source === 'railway') {
    return (
      <svg viewBox="0 0 24 24" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M4 17h16" />
        <path d="M5 13h14a3 3 0 0 0 0-6H8a4 4 0 0 0-3 6z" />
        <path d="M7 20l2-3M17 20l-2-3" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="8" />
    </svg>
  );
}

export function SourceBadge({ source }) {
  const key = String(source || 'unknown').trim().toLowerCase();
  const config = SOURCE_STYLES[key] || {
    label: source || 'Unknown',
    classes:
      'bg-[var(--bdv-badge-neutral-bg)] text-[var(--bdv-badge-neutral-text)] border-[var(--bdv-badge-neutral-border)]'
  };

  return (
    <span
      data-source={key}
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold tracking-tight whitespace-nowrap ${config.classes}`}
    >
      <SourceIcon source={key} />
      <span>{config.label}</span>
    </span>
  );
}
