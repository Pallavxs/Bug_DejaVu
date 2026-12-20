import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Card } from '../../components/Card.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { StateBanner } from '../../components/StateBanner.jsx';
import {
  loadIncidentAnalysis,
  loadProjectInvestigations,
  retryInvestigation,
  runIncidentAnalysis
} from './investigationsSlice.js';
import { AnalysisResultPanel } from './AnalysisResultPanel.jsx';
import { formatRelativeTime, formatTimestamp } from '../../utils/formatters.js';

export function InvestigationsPage() {
  const dispatch = useDispatch();
  const { selectedProjectId } = useSelector((state) => state.projects);
  const {
    feedItems,
    summary,
    feedStatus,
    feedError,
    byIncidentId,
    status,
    error,
    runningStatus,
    runningError,
    retryingByIncidentId = {}
  } = useSelector((state) => state.investigations);

  const [selectedId, setSelectedId] = useState('');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [serviceFilter, setServiceFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [offset, setOffset] = useState(0);
  const inFlightRef = useRef(false);

  useEffect(() => {
    setOffset(0);
  }, [selectedProjectId, sourceFilter, serviceFilter, statusFilter]);

  useEffect(() => {
    if (!selectedProjectId) return undefined;
    let cancelled = false;
    const params = {
      limit: 50,
      offset,
      ...(sourceFilter !== 'all' ? { source: sourceFilter } : {}),
      ...(serviceFilter ? { service: serviceFilter } : {}),
      ...(statusFilter !== 'all' ? { aiJobStatus: statusFilter } : {})
    };
    const refresh = async () => {
      if (inFlightRef.current || cancelled) return;
      inFlightRef.current = true;
      try {
        await dispatch(loadProjectInvestigations({ projectId: selectedProjectId, params }));
      } finally {
        inFlightRef.current = false;
      }
    };
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [dispatch, selectedProjectId, sourceFilter, serviceFilter, statusFilter, offset]);

  const activeIncidentId =
    selectedId && feedItems.some((item) => item.incidentId === selectedId)
      ? selectedId
      : feedItems[0]?.incidentId || '';

  const selectedIncident = feedItems.find((item) => item.incidentId === activeIncidentId) || null;

  useEffect(() => {
    if (activeIncidentId) {
      dispatch(loadIncidentAnalysis(activeIncidentId));
    }
  }, [dispatch, activeIncidentId, selectedIncident?.aiJobStatus]);

  if (!selectedProjectId) {
    return (
      <StateBanner
        type="empty"
        title="No project selected"
        message="Select a project to monitor automatic AI investigations."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-3 grid-cols-2 md:grid-cols-5">
        {[
          {
            label: 'Monitored Services',
            value: summary.monitoredServices?.length ?? 0,
            subtext: 'Reporting incidents'
          },
          {
            label: 'Active Incidents',
            value: summary.activeIncidents ?? 0,
            subtext: `${summary.totalIncidents ?? 0} total`
          },
          {
            label: 'In Progress',
            value: (summary.queued ?? 0) + (summary.investigating ?? 0),
            subtext: `${summary.queued ?? 0} queued · ${summary.investigating ?? 0} running`
          },
          {
            label: 'Completed',
            value: summary.completed ?? 0,
            subtext: 'Automatic & manual'
          },
          {
            label: 'Failed / DLQ',
            value: summary.failed ?? 0,
            subtext: 'Eligible for retry'
          }
        ].map((metric) => (
          <div
            key={metric.label}
            className="rounded-xl border border-[var(--bdv-border)] bg-[var(--bdv-surface)] px-4 py-3"
          >
            <div className="text-[11px] font-medium text-[var(--bdv-text-muted)]">{metric.label}</div>
            <div className="mt-1 text-xl font-semibold text-[var(--bdv-text)] tabular-nums">{metric.value}</div>
            <div className="mt-0.5 text-[11px] text-[var(--bdv-text-muted)]">{metric.subtext}</div>
          </div>
        ))}
      </div>

      {feedError && (
        <StateBanner
          type="error"
          title="Investigation feed error"
          message={typeof feedError === 'string' ? feedError : feedError.message || 'Failed to load investigation feed'}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5 space-y-4">
          <Card
            title="Automatic Investigation Feed"
            subtitle="Live polling every 5s · Errors auto-enqueue AI investigations"
          >
            <div className="grid grid-cols-3 gap-2 mb-4">
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                aria-label="Filter by source"
                className="rounded-lg border border-[var(--bdv-input-border)] bg-[var(--bdv-input-bg)] px-2.5 py-1.5 text-xs text-[var(--bdv-text)]"
              >
                <option value="all">All sources</option>
                <option value="docker">Docker</option>
                <option value="railway">Railway</option>
                <option value="cloudwatch">CloudWatch</option>
              </select>

              <select
                value={serviceFilter}
                onChange={(e) => setServiceFilter(e.target.value)}
                aria-label="Filter by service"
                className="rounded-lg border border-[var(--bdv-input-border)] bg-[var(--bdv-input-bg)] px-2.5 py-1.5 text-xs text-[var(--bdv-text)]"
              >
                <option value="">All services</option>
                {(summary.monitoredServices || []).map((svc) => (
                  <option key={svc} value={svc}>
                    {svc}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by investigation status"
                className="rounded-lg border border-[var(--bdv-input-border)] bg-[var(--bdv-input-bg)] px-2.5 py-1.5 text-xs text-[var(--bdv-text)]"
              >
                <option value="all">All statuses</option>
                <option value="queued">Queued</option>
                <option value="collecting_context">Collecting Context</option>
                <option value="investigating">Investigating</option>
                <option value="completed">Completed</option>
                <option value="failed">Failed</option>
                <option value="dead_letter">Dead Letter</option>
              </select>
            </div>

            {feedStatus === 'loading' && feedItems.length === 0 ? (
              <p className="text-xs text-[var(--bdv-text-muted)]">Loading automatic investigations...</p>
            ) : feedItems.length === 0 ? (
              <p className="text-xs text-[var(--bdv-text-muted)]">
                No incidents match the current filters. When an error is detected in any monitored service,
                an investigation will appear here automatically.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {feedItems.map((inc) => {
                  const isSelected = inc.incidentId === activeIncidentId;
                  const canRetry = inc.aiJobStatus === 'failed' || inc.aiJobStatus === 'dead_letter';
                  return (
                    <li
                      key={inc.incidentId}
                      onClick={() => setSelectedId(inc.incidentId)}
                      className={`rounded-lg border p-3 cursor-pointer transition-colors ${
                        isSelected
                          ? 'border-[var(--bdv-accent)] bg-[var(--bdv-accent-soft)]'
                          : 'border-[var(--bdv-border)] bg-[var(--bdv-surface)] hover:bg-[var(--bdv-surface-hover)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--bdv-text)] truncate">
                            {inc.title}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--bdv-text-muted)]">
                            <span className="font-mono">{inc.service}</span>
                            <span>·</span>
                            <span className="uppercase">{inc.source || 'unknown'}</span>
                            <span>·</span>
                            <span>{inc.occurrenceCount || 1}x</span>
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <StatusBadge value={inc.severity} />
                          <StatusBadge value={inc.aiJobStatus || 'pending'} />
                        </div>
                      </div>

                      {inc.latestAnalysis?.summary && (
                        <p className="mt-2 text-[11px] text-[var(--bdv-text-secondary)] line-clamp-2">
                          {inc.latestAnalysis.summary}
                        </p>
                      )}

                      <div className="mt-2 flex items-center justify-between text-[10px] text-[var(--bdv-text-muted)]">
                        <span>
                          First: {formatRelativeTime(inc.firstSeenAt)} · Last: {formatRelativeTime(inc.lastSeenAt)}
                        </span>
                        {canRetry && (
                          <button
                            type="button"
                            disabled={Boolean(retryingByIncidentId[inc.incidentId])}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!retryingByIncidentId[inc.incidentId]) {
                                dispatch(retryInvestigation(inc.incidentId));
                              }
                            }}
                            className="rounded border border-[var(--bdv-border)] bg-[var(--bdv-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--bdv-accent-text)] hover:bg-[var(--bdv-surface-hover)] disabled:opacity-50 cursor-pointer"
                          >
                            {retryingByIncidentId[inc.incidentId] ? 'Retrying...' : 'Retry'}
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        <div className="lg:col-span-7 space-y-4">
          {selectedIncident ? (
            <>
              <Card
                title={selectedIncident.title}
                subtitle={`Service: ${selectedIncident.service} · Source: ${selectedIncident.source || 'unknown'} · First seen ${formatTimestamp(selectedIncident.firstSeenAt)} · Last seen ${formatTimestamp(selectedIncident.lastSeenAt)}`}
                action={<StatusBadge value={selectedIncident.aiJobStatus || 'pending'} />}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--bdv-text-muted)]">
                  <span>
                    Incident ID: <span className="font-mono">{selectedIncident.incidentId}</span> · Occurrences:{' '}
                    <strong className="text-[var(--bdv-text-secondary)]">{selectedIncident.occurrenceCount}</strong>
                  </span>
                  <button
                    type="button"
                    disabled={runningStatus === 'loading'}
                    onClick={() => dispatch(runIncidentAnalysis(selectedIncident.incidentId))}
                    className="rounded-lg bg-[var(--bdv-accent)] px-3 py-1.5 text-xs font-medium text-[var(--bdv-accent-contrast)] hover:bg-[var(--bdv-accent-hover)] disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    {runningStatus === 'loading' ? 'Investigating...' : 'Investigate again'}
                  </button>
                </div>
              </Card>

              <AnalysisResultPanel
                analysis={byIncidentId[activeIncidentId]?.latest || null}
                aiJobStatus={selectedIncident.aiJobStatus || 'pending'}
                status={status}
                error={error}
                runningStatus={runningStatus}
                runningError={runningError}
                onRunAnalysis={() => dispatch(runIncidentAnalysis(activeIncidentId))}
                onRetryAnalysis={() => dispatch(retryInvestigation(activeIncidentId))}
              />
            </>
          ) : (
            <Card title="Investigation Details">
              <p className="text-xs text-[var(--bdv-text-muted)]">
                Select an incident from the Automatic Investigation Feed to view its root cause analysis,
                supporting evidence, and remediation steps.
              </p>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
