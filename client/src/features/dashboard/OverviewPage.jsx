import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { Card } from '../../components/Card.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { StateBanner } from '../../components/StateBanner.jsx';
import { loadProjectIncidents } from '../incidents/incidentsSlice.js';
import { loadProjectLogs } from '../logs/logsSlice.js';
import { loadProjectAgents } from '../agents/agentsSlice.js';
import { fetchProjectOverview } from '../../services/project.service.js';
import { usePolling } from '../../hooks/usePolling.js';
import { formatRelativeTime, formatTimestamp, isStale } from '../../utils/formatters.js';

function MetricCard({ label, value, hint }) {
  return (
    <div className="rounded-xl border border-[var(--bdv-border)] bg-[var(--bdv-surface)] p-4 shadow-[var(--bdv-shadow-card)]">
      <div className="text-[11px] font-medium text-[var(--bdv-text-muted)] uppercase tracking-wider">{label}</div>
      <div className="mt-2 text-2xl font-semibold tracking-tight text-[var(--bdv-text)] tabular-nums">{value}</div>
      {hint && <div className="mt-1 text-[11px] text-[var(--bdv-text-subtle)]">{hint}</div>}
    </div>
  );
}

export function OverviewPage() {
  const dispatch = useDispatch();
  const { items: projects, selectedProjectId } = useSelector((state) => state.projects);
  const { items: incidents, status: incStatus, error: incError, lastFetchedAt } = useSelector(
    (state) => state.incidents
  );
  const { items: logs, nextToken } = useSelector((state) => state.logs);
  const { items: agents } = useSelector((state) => state.agents);
  const health = useSelector((state) => state.health);
  const [overview, setOverview] = useState(null);

  const refreshAll = useCallback(async () => {
    if (!selectedProjectId) return;
    const [, , , overviewRes] = await Promise.all([
      dispatch(loadProjectIncidents({ projectId: selectedProjectId, params: { limit: 50 } })),
      dispatch(loadProjectLogs({ projectId: selectedProjectId, params: { limit: 50 }, ignoreSourceCheck: true })),
      dispatch(loadProjectAgents(selectedProjectId)),
      fetchProjectOverview(selectedProjectId).catch(() => null)
    ]);
    if (overviewRes) setOverview(overviewRes);
  }, [dispatch, selectedProjectId]);

  useEffect(() => {
    setOverview(null);
    refreshAll();
  }, [refreshAll]);

  usePolling(refreshAll, 5000, Boolean(selectedProjectId));

  const activeIncidents = incidents.filter((i) => i.status === 'open' || i.status === 'investigating');
  const criticalIncidents = incidents.filter((i) => i.severity === 'fatal');
  const healthyAgents = agents.filter((a) => {
    const state = a.computedHealth?.state;
    if (state) return state === 'connected' || state === 'degraded';
    return (a.status === 'healthy' || a.status === 'degraded') && !isStale(a.updatedAt || a.timestamp, 90000);
  });

  // Build service health map from real incidents + logs
  const serviceMap = new Map();
  for (const log of logs) {
    if (!log.service) continue;
    const entry = serviceMap.get(log.service) || { service: log.service, logs: 0, activeIncidents: 0 };
    entry.logs += 1;
    serviceMap.set(log.service, entry);
  }
  for (const inc of activeIncidents) {
    if (!inc.service) continue;
    const entry = serviceMap.get(inc.service) || { service: inc.service, logs: 0, activeIncidents: 0 };
    entry.activeIncidents += 1;
    serviceMap.set(inc.service, entry);
  }
  const services = [...serviceMap.values()];

  return (
    <div className="space-y-6">
      {!selectedProjectId && (
        <StateBanner
          type="empty"
          title="No project selected"
          message="Create or select a project in the Projects page to inspect live logs, incidents, and agent health."
          action={
            <Link
              to="/projects"
              className="rounded-lg bg-[var(--bdv-accent)] px-3 py-1.5 text-xs font-medium text-[var(--bdv-accent-contrast)] hover:bg-[var(--bdv-accent-hover)] transition-colors"
            >
              Go to Projects
            </Link>
          }
        />
      )}

      {incError && <StateBanner type="error" title="Failed to load project overview" message={incError} />}

      {lastFetchedAt && isStale(lastFetchedAt, 15000) && (
        <StateBanner
          type="warning"
          title="Data may be stale"
          message={`Last successful refresh was ${formatRelativeTime(lastFetchedAt)}.`}
        />
      )}

      <div className="grid gap-4 grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
        <MetricCard
          label="Total Incidents"
          value={selectedProjectId ? (overview?.totalIncidents ?? incidents.length) : '—'}
          hint={selectedProjectId ? 'Persisted in project' : 'Select project'}
        />
        <MetricCard
          label="Active Incidents"
          value={selectedProjectId ? (overview?.activeIncidents ?? activeIncidents.length) : '—'}
          hint="Open / investigating"
        />
        <MetricCard
          label="Critical Incidents"
          value={selectedProjectId ? (overview?.criticalIncidents ?? criticalIncidents.length) : '—'}
          hint="Fatal severity"
        />
        <MetricCard
          label="Recent Logs"
          value={selectedProjectId ? (overview?.recentLogs ?? `${logs.length}${nextToken ? '+' : ''}`) : '—'}
          hint={overview ? `${overview.totalLogs} total stored` : 'Loaded window'}
        />
        <MetricCard
          label="Connected Projects"
          value={overview?.totalProjects ?? projects.length}
          hint="Registered"
        />
        <MetricCard
          label="Agent Health"
          value={
            !selectedProjectId
              ? '—'
              : (overview?.agentSummary?.total ?? agents.length) === 0
                ? 'Unavailable'
                : `${overview?.agentSummary?.online ?? healthyAgents.length}/${overview?.agentSummary?.total ?? agents.length} online`
          }
          hint={(overview?.agentSummary?.total ?? agents.length) === 0 ? 'No heartbeats yet' : 'Based on 90s freshness'}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card
          noPadding
          className="lg:col-span-2"
          title="Recent Incidents"
          subtitle="Latest correlated incidents in the selected project"
          action={
            <Link to="/incidents" className="text-xs font-medium text-[var(--bdv-accent-text)] hover:text-[var(--bdv-accent-text-hover)]">
              View all
            </Link>
          }
        >
          {incStatus === 'loading' && incidents.length === 0 ? (
            <div className="p-5 text-xs text-[var(--bdv-text-muted)]">Loading incidents...</div>
          ) : incidents.length === 0 ? (
            <div className="p-5 text-xs text-[var(--bdv-text-muted)]">No incidents recorded for this project yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--bdv-border)] bg-[var(--bdv-table-header-bg)] text-[11px] font-medium text-[var(--bdv-text-muted)] uppercase tracking-wider">
                    <th className="py-2.5 pl-5 pr-3">Incident</th>
                    <th className="py-2.5 px-3">Severity</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Count</th>
                    <th className="py-2.5 pl-3 pr-5">Last Seen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--bdv-border-subtle)]">
                  {incidents.slice(0, 6).map((inc) => (
                    <tr key={inc.incidentId} className="hover:bg-[var(--bdv-surface-hover)] transition-colors">
                      <td className="py-3 pl-5 pr-3">
                        <Link
                          to={`/incidents/${inc.incidentId}`}
                          className="font-medium text-[var(--bdv-text)] hover:text-[var(--bdv-accent-text)] transition-colors"
                        >
                          {inc.title || inc.fingerprint || inc.incidentId}
                        </Link>
                        <div className="font-mono text-[11px] text-[var(--bdv-text-subtle)] mt-0.5">{inc.incidentId.slice(0, 8)}</div>
                      </td>
                      <td className="py-3 px-3"><StatusBadge value={inc.severity} /></td>
                      <td className="py-3 px-3"><StatusBadge value={inc.status} /></td>
                      <td className="py-3 px-3 font-mono tabular-nums text-[var(--bdv-text-secondary)]">{inc.occurrenceCount || 1}</td>
                      <td className="py-3 pl-3 pr-5 text-[var(--bdv-text-muted)] tabular-nums whitespace-nowrap">
                        {formatTimestamp(inc.lastSeenAt || inc.updatedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <div className="space-y-6">
          <Card title="Service Health" subtitle="Derived from observed logs and active incidents">
            {services.length === 0 ? (
              <p className="text-xs text-[var(--bdv-text-muted)]">No service telemetry observed yet.</p>
            ) : (
              <ul className="divide-y divide-[var(--bdv-border-subtle)] -my-1 text-xs">
                {services.map((svc) => (
                  <li key={svc.service} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--bdv-text)] truncate">{svc.service}</div>
                      <div className="text-[11px] text-[var(--bdv-text-subtle)] tabular-nums">{svc.logs} recent logs</div>
                    </div>
                    <StatusBadge
                      value={svc.activeIncidents > 0 ? 'degraded' : 'healthy'}
                      label={svc.activeIncidents > 0 ? `${svc.activeIncidents} active` : 'Healthy'}
                    />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Source &amp; Backend Health" subtitle="Heartbeat freshness &amp; infrastructure">
            <dl className="divide-y divide-[var(--bdv-border-subtle)] -my-1 text-xs">
              <div className="py-2.5 flex items-center justify-between">
                <dt className="text-[var(--bdv-text-muted)]">Backend API</dt>
                <dd><StatusBadge value={health.data?.status || 'unavailable'} /></dd>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <dt className="text-[var(--bdv-text-muted)]">SQS Log Queue</dt>
                <dd><StatusBadge value={health.data?.subsystems?.sqsLogQueue} /></dd>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <dt className="text-[var(--bdv-text-muted)]">Reported Agents</dt>
                <dd className="font-mono tabular-nums text-[var(--bdv-text-secondary)]">{agents.length}</dd>
              </div>
            </dl>
          </Card>
        </div>
      </div>
    </div>
  );
}
