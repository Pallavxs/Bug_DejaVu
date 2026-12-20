import { Card } from '../../components/Card.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { StateBanner } from '../../components/StateBanner.jsx';
import { CopyButton } from '../../components/CopyButton.jsx';
import { formatTimestamp } from '../../utils/formatters.js';

export function formatStructuredError(err) {
  if (!err) return '';
  if (typeof err === 'string') return err;
  const code = err.code || '';
  const status = Number(err.status || 0);
  if (code === 'OFFLINE') {
    return 'Your browser appears to be offline. Reconnect to the network and retry.';
  }
  if (code === 'ABORTED') {
    return 'The request was cancelled before completion.';
  }
  if (code === 'TIMEOUT') {
    return `Request timed out waiting for the backend or AI provider (${err.message || 'timeout'}).`;
  }
  if (code === 'NETWORK_ERROR' || status === 0) {
    return 'Backend API is unreachable or blocked by CORS. Verify the backend server is running.';
  }
  if (status === 401) {
    return `Authentication required (HTTP 401): ${err.message || 'Unauthorized'}`;
  }
  if (status === 403) {
    return `Access denied (HTTP 403): ${err.message || 'Forbidden'}`;
  }
  if (status === 404) {
    return `Resource not found (HTTP 404): ${err.message || 'Not found'}`;
  }
  if (status === 429) {
    return `Rate limited (HTTP 429): ${err.message || 'Too many requests; retry shortly'}`;
  }
  if (status === 503) {
    return `Service unavailable (HTTP 503): ${err.message || 'AI provider or backend unavailable'}`;
  }
  if (status >= 400 && status < 500) {
    return `Request rejected (HTTP ${status}): ${err.message || 'Bad request'}`;
  }
  if (status >= 500) {
    return `Backend or AI provider error (HTTP ${status}): ${err.message || 'Internal error'}`;
  }
  return err.message || 'Unknown error';
}

export function AnalysisResultPanel({
  analysis,
  aiJobStatus = 'pending',
  status,
  error,
  runningStatus,
  runningError,
  onRunAnalysis,
  onRetryAnalysis
}) {
  if (status === 'loading') {
    return (
      <Card title="AI Investigation">
        <p className="text-xs text-[var(--bdv-text-muted)]">Loading persisted AI analysis...</p>
      </Card>
    );
  }

  if (error && !analysis) {
    return (
      <StateBanner
        type="error"
        title="Unable to load AI investigation details"
        message={formatStructuredError(error)}
      />
    );
  }

  if (!analysis) {
    const isFailed = aiJobStatus === 'failed' || aiJobStatus === 'dead_letter';
    const isActive =
      aiJobStatus === 'queued' ||
      aiJobStatus === 'collecting_context' ||
      aiJobStatus === 'investigating' ||
      aiJobStatus === 'running';

    return (
      <div className="space-y-4">
        {runningError && (
          <StateBanner type="error" title="AI Investigation Failed" message={formatStructuredError(runningError)} />
        )}
        <Card
          title="AI Investigation"
          subtitle={
            isFailed
              ? `Investigation ${aiJobStatus === 'dead_letter' ? 'moved to dead-letter queue' : 'failed'}`
              : isActive
                ? `Investigation in progress (${aiJobStatus.replace('_', ' ')})`
                : 'No persisted analysis result available yet'
          }
          action={
            isFailed && onRetryAnalysis ? (
              <button
                type="button"
                onClick={onRetryAnalysis}
                className="rounded-lg bg-[var(--bdv-accent)] px-3 py-1.5 text-xs font-medium text-[var(--bdv-accent-contrast)] hover:bg-[var(--bdv-accent-hover)] cursor-pointer transition-colors"
              >
                Retry Investigation
              </button>
            ) : (
              onRunAnalysis && (
                <button
                  type="button"
                  disabled={runningStatus === 'loading'}
                  onClick={onRunAnalysis}
                  className="rounded-lg bg-[var(--bdv-accent)] px-3 py-1.5 text-xs font-medium text-[var(--bdv-accent-contrast)] hover:bg-[var(--bdv-accent-hover)] disabled:opacity-50 cursor-pointer transition-colors"
                >
                  {runningStatus === 'loading' ? 'Investigating with Ollama...' : 'Run AI Investigation'}
                </button>
              )
            )
          }
        >
          <p className="text-xs text-[var(--bdv-text-muted)]">
            {isFailed
              ? 'The automatic AI investigation failed. Click Retry Investigation to re-queue it, or Run AI Investigation to execute immediately.'
              : isActive
                ? `This incident is currently in stage "${aiJobStatus}". The page polls every 5s and will display the report automatically once persisted.`
                : 'No analysis result is persisted yet. Automatic investigation will enqueue when triggered, or you can run it manually.'}
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {runningError && (
        <StateBanner type="error" title="Re-investigation Failed" message={formatStructuredError(runningError)} />
      )}
      <StateBanner
        type="info"
        title="AI Hypothesis — Human Verification Required"
        message="Probable root causes below are AI-generated hypotheses based on retrieved logs, not guaranteed facts. Suggested commands are never executed automatically."
      />

      <Card
        title="Investigation Summary"
        subtitle={`Provider: ${analysis.provider || 'ollama'} · Model: ${analysis.model || 'unknown'} · Generated ${formatTimestamp(analysis.generatedAt)}${typeof analysis.latencyMs === 'number' ? ` · ${(analysis.latencyMs / 1000).toFixed(1)}s` : ''}`}
        action={
          onRunAnalysis && (
            <button
              type="button"
              disabled={runningStatus === 'loading'}
              onClick={onRunAnalysis}
              className="rounded-lg border border-[var(--bdv-border)] bg-[var(--bdv-surface)] px-2.5 py-1 text-xs font-medium text-[var(--bdv-text-secondary)] hover:bg-[var(--bdv-surface-hover)] disabled:opacity-50 cursor-pointer transition-colors"
            >
              {runningStatus === 'loading' ? 'Investigating...' : 'Investigate again'}
            </button>
          )
        }
      >
        <p className="text-sm text-[var(--bdv-text-secondary)] leading-relaxed">{analysis.summary}</p>
        {analysis.correlationId && (
          <div className="mt-2.5 pt-2 border-t border-[var(--bdv-border-subtle)] flex items-center justify-between text-[11px] text-[var(--bdv-text-muted)]">
            <span>Correlation ID: <span className="font-mono">{analysis.correlationId}</span></span>
            <CopyButton text={analysis.correlationId} label="Copy ID" />
          </div>
        )}
      </Card>

      <Card
        title="Probable Root Cause (Hypothesis)"
        action={
          <StatusBadge
            value={analysis.probableRootCause?.confidence || 'medium'}
            label={`Confidence: ${analysis.probableRootCause?.confidence || 'medium'}`}
          />
        }
      >
        <div className="space-y-2 text-xs">
          <div className="font-semibold text-[var(--bdv-text)]">{analysis.probableRootCause?.statement}</div>
          {analysis.probableRootCause?.reasoning && (
            <p className="text-[var(--bdv-text-muted)] leading-relaxed">{analysis.probableRootCause.reasoning}</p>
          )}
        </div>
      </Card>

      {Array.isArray(analysis.timeline) && analysis.timeline.length > 0 && (
        <Card title="Incident Timeline" subtitle="Chronological events reconstructed from context">
          <ol className="space-y-2 text-xs">
            {analysis.timeline.map((step, idx) => (
              <li key={idx} className="flex items-start gap-3 border-l-2 border-[var(--bdv-accent-border)] pl-3 py-0.5">
                <span className="font-mono text-[11px] text-[var(--bdv-text-muted)] shrink-0">
                  {formatTimestamp(step.timestamp)}
                </span>
                <div className="min-w-0">
                  {step.service && (
                    <span className="font-mono text-[11px] font-medium text-[var(--bdv-accent-text)] mr-1.5">
                      [{step.service}]
                    </span>
                  )}
                  <span className="text-[var(--bdv-text-secondary)]">{step.summary}</span>
                </div>
              </li>
            ))}
          </ol>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Supporting Evidence" subtitle="Referenced log event IDs">
          {!analysis.evidence || analysis.evidence.length === 0 ? (
            <p className="text-xs text-[var(--bdv-text-muted)]">No evidence references recorded.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {analysis.evidence.map((ev) => (
                <li key={ev.eventId} className="rounded-lg border border-[var(--bdv-border)] bg-[var(--bdv-surface-muted)] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[var(--bdv-accent-text)] truncate">
                      {ev.eventId}
                    </span>
                    <CopyButton text={ev.eventId} label="Copy" />
                  </div>
                  {ev.excerpt && (
                    <div className="mt-1.5 font-mono text-[11px] text-[var(--bdv-text-secondary)] break-words">
                      {ev.excerpt}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Suggested Debugging &amp; Fixes" subtitle="Manual review required before applying">
          {!analysis.suggestedFixes || analysis.suggestedFixes.length === 0 ? (
            <p className="text-xs text-[var(--bdv-text-muted)]">No suggested fixes provided.</p>
          ) : (
            <ul className="list-disc pl-4 space-y-1.5 text-xs text-[var(--bdv-text-secondary)] leading-relaxed">
              {analysis.suggestedFixes.map((fix, idx) => (
                <li key={idx}>{fix}</li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {Array.isArray(analysis.timeline) && analysis.timeline.length > 0 && (
        <Card title="Incident Timeline" subtitle="Chronological events reconstructed from context">
          <ol className="space-y-2 text-xs">
            {analysis.timeline.map((step, idx) => (
              <li key={idx} className="flex items-start gap-3 border-l-2 border-[var(--bdv-accent-border)] pl-3 py-0.5">
                <span className="font-mono text-[11px] text-[var(--bdv-text-muted)] shrink-0">
                  {formatTimestamp(step.timestamp)}
                </span>
                <div className="min-w-0">
                  {step.service && (
                    <span className="font-mono text-[11px] font-medium text-[var(--bdv-accent-text)] mr-1.5">
                      [{step.service}]
                    </span>
                  )}
                  <span className="text-[var(--bdv-text-secondary)]">{step.summary}</span>
                </div>
              </li>
            ))}
          </ol>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Related Services">
          {!analysis.relatedServices || analysis.relatedServices.length === 0 ? (
            <p className="text-xs text-[var(--bdv-text-muted)]">None identified.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {analysis.relatedServices.map((svc) => (
                <span
                  key={svc}
                  className="rounded-md border border-[var(--bdv-border)] bg-[var(--bdv-surface-muted)] px-2 py-0.5 font-mono text-xs text-[var(--bdv-text-secondary)]"
                >
                  {svc}
                </span>
              ))}
            </div>
          )}
        </Card>

        <Card title="Limitations &amp; Missing Information">
          {!analysis.limitations || analysis.limitations.length === 0 ? (
            <p className="text-xs text-[var(--bdv-text-muted)]">No limitations reported.</p>
          ) : (
            <ul className="list-disc pl-4 space-y-1 text-xs text-[var(--bdv-text-muted)] leading-relaxed">
              {analysis.limitations.map((lim, idx) => (
                <li key={idx}>{lim}</li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
