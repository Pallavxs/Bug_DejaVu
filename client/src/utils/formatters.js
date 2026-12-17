export function formatTimestamp(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return String(isoString);
  return date.toLocaleString();
}

export function formatRelativeTime(isoString) {
  if (!isoString) return 'Never';
  const ms = Date.now() - new Date(isoString).getTime();
  if (Number.isNaN(ms)) return String(isoString);
  if (ms < 5000) return 'just now';
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

export function isStale(isoString, thresholdMs = 30000) {
  if (!isoString) return false;
  const ms = Date.now() - new Date(isoString).getTime();
  return !Number.isNaN(ms) && ms > thresholdMs;
}
