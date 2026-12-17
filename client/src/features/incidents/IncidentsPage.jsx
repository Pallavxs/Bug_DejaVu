import { useCallback, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { Card } from '../../components/Card.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { StateBanner } from '../../components/StateBanner.jsx';
import { loadProjectIncidents, setIncidentFilters } from './incidentsSlice.js';
import { usePolling } from '../../hooks/usePolling.js';
import { formatTimestamp } from '../../utils/formatters.js';

const STATUS_LABELS = {
  open: 'New',
  investigating: 'Investigating',
  analyzed: 'Analyzed',
  resolved: 'Resolved',
  failed: 'Failed'
};

export function IncidentsPage() {
  const dispatch = useDispatch();
  const { selectedProjectId } = useSelector((state) => state.projects);
  const { items, filters, status, refreshing, error } = useSelector((state) => state.incidents);

  const fetchIncidents = useCallback(async () => {
    if (!selectedProjectId) return;
    await dispatch(
      loadProjectIncidents({
        projectId: selectedProjectId,
        params: { status: filters.status, limit: 50 }
      })
    );
  }, [dispatch, selectedProjectId, filters.status]);

  useEffect(() => {
    fetchIncidents();
  }, [fetchIncidents]);

  usePolling(fetchIncidents, 5000, Boolean(selectedProjectId));

  const visible = items
    .filter((inc) => (!filters.severity ? true : inc.severity === filters.severity))
    .filter((inc) =>
      !filters.search
        ? true
        : `${inc.title} ${inc.service} ${inc.fingerprint || ''} ${inc.incidentId}`
            .toLowerCase()
            .includes(filters.search.toLowerCase())
    );

  if (!selectedProjectId) {
    return (
      <StateBanner
        type="empty"
        title="No project selected"
        message="Select a project in the sidebar to view its incidents."
      />
    );
  }

  return (
    <div className="space-y-4">
      <Card title="Incident Filters">
        <div className="grid gap-3 md:grid-cols-3">
          <select
            value={filters.severity}
            onChange={(e) => dispatch(setIncidentFilters({ severity: e.target.value }))}
            aria-label="Filter incidents by severity"
            className="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
          >
            <option value="">All severities</option>
            <option value="warn">warn</option>
            <option value="error">error</option>
            <option value="fatal">fatal</option>
          </select>
          <select
            value={filters.status}
            onChange={(e) => dispatch(setIncidentFilters({ status: e.target.value }))}
            aria-label="Filter incidents by status"
            className="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
          >
            <option value="">All statuses</option>
            <option value="open">New (open)</option>
            <option value="investigating">Investigating</option>
            <option value="analyzed">Analyzed</option>
            <option value="resolved">Resolved</option>
          </select>
          <input
            type="search"
            value={filters.search}
            onChange={(e) => dispatch(setIncidentFilters({ search: e.target.value }))}
            placeholder="Search incidents..."
            aria-label="Search incidents"
            className="rounded-md border border-zinc-200 px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </Card>

      {error && <StateBanner type="error" title="Failed to load incidents" message={error} />}

      <Card
        title="Incidents"
        subtitle={refreshing ? 'Refreshing...' : `${visible.length} incident(s)`}
      >
        {status === 'loading' && items.length === 0 ? (
          <p className="text-xs text-zinc-500">Loading incidents...</p>
        ) : visible.length === 0 ? (
          <p className="text-xs text-zinc-500">No incidents found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-200 text-zinc-500">
                  <th className="pb-2 font-medium">Incident / Fingerprint</th>
                  <th className="pb-2 font-medium">Severity</th>
                  <th className="pb-2 font-medium">Status</th>
                  <th className="pb-2 font-medium">AI Status</th>
                  <th className="pb-2 font-medium">Count</th>
                  <th className="pb-2 font-medium">First Seen</th>
                  <th className="pb-2 font-medium">Last Seen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {visible.map((inc) => (
                  <tr key={inc.incidentId} className="hover:bg-zinc-50">
                    <td className="py-2.5 pr-3">
                      <Link
                        to={`/incidents/${inc.incidentId}`}
                        className="font-medium text-zinc-900 hover:text-indigo-600"
                      >
                        {inc.title}
                      </Link>
                      <div className="font-mono text-[11px] text-zinc-400">
                        fp: {inc.fingerprint || '—'}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3"><StatusBadge value={inc.severity} /></td>
                    <td className="py-2.5 pr-3">
                      <StatusBadge value={inc.status} label={STATUS_LABELS[inc.status] || inc.status} />
                    </td>
                    <td className="py-2.5 pr-3">
                      <StatusBadge value={inc.aiJobStatus || 'unavailable'} />
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-zinc-700">{inc.occurrenceCount || 1}</td>
                    <td className="py-2.5 pr-3 text-zinc-500">{formatTimestamp(inc.firstSeenAt || inc.createdAt)}</td>
                    <td className="py-2.5 text-zinc-500">{formatTimestamp(inc.lastSeenAt || inc.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
