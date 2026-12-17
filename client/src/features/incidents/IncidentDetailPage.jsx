import { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { Card } from '../../components/Card.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { StateBanner } from '../../components/StateBanner.jsx';
import { loadIncidentDetail } from './incidentsSlice.js';
import { loadIncidentAnalysis } from '../investigations/investigationsSlice.js';
import { AnalysisResultPanel } from '../investigations/AnalysisResultPanel.jsx';
import { formatTimestamp } from '../../utils/formatters.js';

export function IncidentDetailPage() {
  const { incidentId } = useParams();
  const dispatch = useDispatch();
  const { selectedIncident, detailStatus, detailError } = useSelector((state) => state.incidents);
  const { byIncidentId, status: analysisStatus, error: analysisError } = useSelector(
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
    return <Card><p className="text-xs text-zinc-500">Loading incident detail...</p></Card>;
  }

  if (detailError) {
    return <StateBanner type="error" title="Failed to load incident" message={detailError} />;
  }

  if (!selectedIncident) {
    return <StateBanner type="empty" title="Incident not found" message={`No incident found for ${incidentId}`} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link to="/incidents" className="text-xs text-indigo-600 hover:text-indigo-500">
            ← Back to Incidents
          </Link>
          <h2 className="mt-1 text-lg font-semibold text-zinc-900">{selectedIncident.title}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-zinc-500">
            <span className="font-mono">{selectedIncident.incidentId}</span>
            <span>·</span>
            <span>Service: {selectedIncident.service}</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge value={selectedIncident.severity} />
          <StatusBadge value={selectedIncident.status} />
          <StatusBadge value={selectedIncident.aiJobStatus || 'unavailable'} />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card title="Occurrences">
          <div className="text-xl font-semibold text-zinc-900">
            {selectedIncident.occurrenceCount || 1}
          </div>
        </Card>
        <Card title="First Seen">
          <div className="text-xs text-zinc-700">
            {formatTimestamp(selectedIncident.firstSeenAt || selectedIncident.createdAt)}
          </div>
        </Card>
        <Card title="Last Seen">
          <div className="text-xs text-zinc-700">
            {formatTimestamp(selectedIncident.lastSeenAt || selectedIncident.updatedAt)}
          </div>
        </Card>
        <Card title="Fingerprint">
          <div className="font-mono text-xs text-zinc-700">
            {selectedIncident.fingerprint || '—'}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Correlation Signals" subtitle={selectedIncident.correlation?.causalityNote || 'Supporting evidence only'}>
          {selectedIncident.correlation?.signalsSummary?.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {selectedIncident.correlation.signalsSummary.map((sig) => (
                <span key={sig} className="rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-mono text-xs text-zinc-700">
                  {sig}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-zinc-500">No cross-event correlation signals recorded.</p>
          )}
        </Card>

        <Card title="Related Log Event IDs" subtitle="Evidence references">
          {selectedIncident.relatedEventIds?.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {selectedIncident.relatedEventIds.map((id) => (
                <span key={id} className="rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-mono text-[11px] text-zinc-700">
                  {id}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-zinc-500">No related event IDs attached.</p>
          )}
        </Card>
      </div>

      <AnalysisResultPanel
        analysis={latestAnalysis}
        status={analysisStatus}
        error={analysisError}
      />
    </div>
  );
}
