import { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { Card } from '../../components/Card.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { StateBanner } from '../../components/StateBanner.jsx';
import { CopyButton } from '../../components/CopyButton.jsx';
import { loadIncidentDetail } from './incidentsSlice.js';
import { loadIncidentAnalysis, runIncidentAnalysis } from '../investigations/investigationsSlice.js';
import { AnalysisResultPanel } from '../investigations/AnalysisResultPanel.jsx';
import { formatTimestamp } from '../../utils/formatters.js';

export function IncidentDetailPage() {
  const { incidentId } = useParams();
  const dispatch = useDispatch();
  const { selectedIncident, detailStatus, detailError } = useSelector((state) => state.incidents);
  const { byIncidentId, status: analysisStatus, error: analysisError, runningStatus, runningError } = useSelector(
    (state) => state.investigations
  );

  useEffect(() => {
    if (incidentId) {
      dispatch(loadIncidentDetail(incidentId));
      dispatch(loadIncidentAnalysis(incidentId));
    }
  }, [dispatch, incidentId]);

  const analysisBundle = byIncidentId[incidentId];
  const latestAnalysis = analysisBundle?.latest || null;

  if (detailStatus === 'loading' && !selectedIncident) {
    return <Card><p className="text-xs text-[var(--bdv-text-muted)]">Loading incident detail...</p></Card>;
  }

  if (detailError) {
    return <StateBanner type="error" title="Failed to load incident" message={detailError} />;
  }

  if (!selectedIncident) {
    return <StateBanner type="empty" title="Incident not found" message={`No incident found for ${incidentId}`} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link to="/incidents" className="text-xs font-medium text-[var(--bdv-accent-text)] hover:text-[var(--bdv-accent-text-hover)]">
            ← Back to Incidents
          </Link>
          <h2 className="mt-1.5 text-lg font-semibold tracking-tight text-[var(--bdv-text)]">
            {selectedIncident.title}
          </h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[var(--bdv-text-muted)]">
            <span className="font-mono text-[11px]">{selectedIncident.incidentId}</span>
            <CopyButton text={selectedIncident.incidentId} label="Copy ID" />
            <span>·</span>
            <span>Service: <strong className="font-medium text-[var(--bdv-text-secondary)]">{selectedIncident.service}</strong></span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge value={selectedIncident.severity} />
          <StatusBadge value={selectedIncident.status} />
          <StatusBadge value={selectedIncident.aiJobStatus || 'unavailable'} />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card title="Occurrences">
          <div className="text-2xl font-semibold text-[var(--bdv-text)] tabular-nums">
            {selectedIncident.occurrenceCount || 1}
          </div>
        </Card>
        <Card title="First Seen">
          <div className="text-xs font-mono tabular-nums text-[var(--bdv-text-secondary)]">
            {formatTimestamp(selectedIncident.firstSeenAt || selectedIncident.createdAt)}
          </div>
        </Card>
        <Card title="Last Seen">
          <div className="text-xs font-mono tabular-nums text-[var(--bdv-text-secondary)]">
            {formatTimestamp(selectedIncident.lastSeenAt || selectedIncident.updatedAt)}
          </div>
        </Card>
        <Card title="Fingerprint">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs text-[var(--bdv-text-secondary)] truncate">
              {selectedIncident.fingerprint || '—'}
            </span>
            {selectedIncident.fingerprint && (
              <CopyButton text={selectedIncident.fingerprint} label="Copy" />
            )}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Correlation Signals" subtitle={selectedIncident.correlation?.causalityNote || 'Supporting evidence only'}>
          {selectedIncident.correlation?.signalsSummary?.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {selectedIncident.correlation.signalsSummary.map((sig) => (
                <span key={sig} className="rounded-md border border-[var(--bdv-border)] bg-[var(--bdv-surface-muted)] px-2 py-0.5 font-mono text-[11px] text-[var(--bdv-text-secondary)]">
                  {sig}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[var(--bdv-text-muted)]">No cross-event correlation signals recorded.</p>
          )}
        </Card>

        <Card title="Related Log Event IDs" subtitle="Evidence references">
          {selectedIncident.relatedEventIds?.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {selectedIncident.relatedEventIds.map((id) => (
                <span key={id} className="rounded-md border border-[var(--bdv-border)] bg-[var(--bdv-surface-muted)] px-2 py-0.5 font-mono text-[11px] text-[var(--bdv-text-secondary)]">
                  {id}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[var(--bdv-text-muted)]">No related event IDs attached.</p>
          )}
        </Card>
      </div>

      <AnalysisResultPanel
        analysis={latestAnalysis}
        status={analysisStatus}
        error={analysisError}
        runningStatus={runningStatus}
        runningError={runningError}
        onRunAnalysis={() => dispatch(runIncidentAnalysis(incidentId))}
      />
    </div>
  );
}
