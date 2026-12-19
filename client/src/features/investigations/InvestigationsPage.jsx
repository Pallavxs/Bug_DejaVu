import { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Card } from '../../components/Card.jsx';
import { StateBanner } from '../../components/StateBanner.jsx';
import { loadProjectIncidents } from '../incidents/incidentsSlice.js';
import { loadIncidentAnalysis, runIncidentAnalysis } from './investigationsSlice.js';
import { AnalysisResultPanel } from './AnalysisResultPanel.jsx';

export function InvestigationsPage() {
  const dispatch = useDispatch();
  const { selectedProjectId } = useSelector((state) => state.projects);
  const { items: incidents } = useSelector((state) => state.incidents);
  const { byIncidentId, status, error, runningStatus, runningError } = useSelector(
    (state) => state.investigations
  );
  const [selectedId, setSelectedId] = useState('');

  useEffect(() => {
    if (selectedProjectId && incidents.length === 0) {
      dispatch(loadProjectIncidents({ projectId: selectedProjectId, params: { limit: 50 } }));
    }
  }, [dispatch, selectedProjectId, incidents.length]);

  const activeIncidentId = selectedId || incidents[0]?.incidentId || '';

  useEffect(() => {
    if (activeIncidentId) {
      dispatch(loadIncidentAnalysis(activeIncidentId));
    }
  }, [dispatch, activeIncidentId]);

  if (!selectedProjectId) {
    return (
      <StateBanner
        type="empty"
        title="No project selected"
        message="Select a project to inspect AI incident investigations."
      />
    );
  }

  return (
    <div className="space-y-6">
      <Card title="Select Incident Investigation" subtitle="Persisted results from GET /v1/incidents/:incidentId/analysis-results">
        {incidents.length === 0 ? (
          <p className="text-xs text-zinc-500">No incidents available in this project yet.</p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={activeIncidentId}
              onChange={(e) => setSelectedId(e.target.value)}
              aria-label="Select incident for AI investigation"
              className="w-full md:w-[420px] rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-800 focus:border-purple-600 focus:outline-none"
            >
              {incidents.map((inc) => (
                <option key={inc.incidentId} value={inc.incidentId}>
                  {inc.title} ({inc.status})
                </option>
              ))}
            </select>
            {activeIncidentId && (
              <button
                type="button"
                disabled={runningStatus === 'loading'}
                onClick={() => dispatch(runIncidentAnalysis(activeIncidentId))}
                className="rounded-lg bg-purple-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-purple-600 disabled:opacity-50 cursor-pointer transition-colors"
              >
                {runningStatus === 'loading' ? 'Investigating with Ollama...' : 'Run AI Investigation'}
              </button>
            )}
          </div>
        )}
      </Card>

      {activeIncidentId && (
        <AnalysisResultPanel
          analysis={byIncidentId[activeIncidentId]?.latest || null}
          status={status}
          error={error}
          runningStatus={runningStatus}
          runningError={runningError}
          onRunAnalysis={() => dispatch(runIncidentAnalysis(activeIncidentId))}
        />
      )}
    </div>
  );
}
