import { Card } from '../../components/Card.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { StateBanner } from '../../components/StateBanner.jsx';
import { formatTimestamp } from '../../utils/formatters.js';

export function AnalysisResultPanel({ analysis, status, error }) {
  if (status === 'loading') {
    return (
      <Card title="AI Investigation">
        <p className="text-xs text-zinc-500">Loading persisted AI analysis...</p>
      </Card>
    );
  }

  if (error) {
    return <StateBanner type="error" title="Failed to load AI analysis" message={error} />;
  }

  if (!analysis) {
    return (
      <Card title="AI Investigation" subtitle="No persisted analysis result available yet">
        <p className="text-xs text-zinc-500">
          Analysis unavailable. The AI worker will submit structured results once it completes
          investigation for this incident.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <StateBanner
        type="info"
        title="AI Hypothesis — Human Verification Required"
        message="Probable root causes below are AI-generated hypotheses based on retrieved logs, not guaranteed facts. Suggested commands are never executed automatically."
      />

      <Card
        title="Investigation Summary"
        subtitle={`Model: ${analysis.model || 'unknown'} · Generated ${formatTimestamp(analysis.generatedAt)}`}
      >
        <p className="text-sm text-zinc-800 leading-relaxed">{analysis.summary}</p>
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
          <div className="font-medium text-zinc-900">{analysis.probableRootCause?.statement}</div>
          {analysis.probableRootCause?.reasoning && (
            <p className="text-zinc-600 leading-relaxed">{analysis.probableRootCause.reasoning}</p>
          )}
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Supporting Evidence" subtitle="Referenced log event IDs">
          {!analysis.evidence || analysis.evidence.length === 0 ? (
            <p className="text-xs text-zinc-500">No evidence references recorded.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {analysis.evidence.map((ev) => (
                <li key={ev.eventId} className="rounded border border-zinc-200 bg-zinc-50 p-2">
                  <div className="font-mono text-[11px] font-semibold text-indigo-700">
                    {ev.eventId}
                  </div>
                  {ev.excerpt && (
                    <div className="mt-1 font-mono text-[11px] text-zinc-700 break-words">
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
            <p className="text-xs text-zinc-500">No suggested fixes provided.</p>
          ) : (
            <ul className="list-disc pl-4 space-y-1.5 text-xs text-zinc-700">
              {analysis.suggestedFixes.map((fix, idx) => (
                <li key={idx}>{fix}</li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Related Services">
          {!analysis.relatedServices || analysis.relatedServices.length === 0 ? (
            <p className="text-xs text-zinc-500">None identified.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {analysis.relatedServices.map((svc) => (
                <span
                  key={svc}
                  className="rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-mono text-xs text-zinc-700"
                >
                  {svc}
                </span>
              ))}
            </div>
          )}
        </Card>

        <Card title="Limitations &amp; Missing Information">
          {!analysis.limitations || analysis.limitations.length === 0 ? (
            <p className="text-xs text-zinc-500">No limitations reported.</p>
          ) : (
            <ul className="list-disc pl-4 space-y-1 text-xs text-zinc-600">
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
