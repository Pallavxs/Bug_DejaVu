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

  const activeFilterCount = [filters.severity, filters.status, filters.search].filter(Boolean).length;

  if (!selectedProjectId) {
    return (
      <StateBanner
        type="empty"
        title="No project selected"
        message="Select a project in the sidebar to view its incidents."
      />
    );
  }

  const inputBase =
    'w-full rounded-lg border px-2.5 py-1.5 text-xs placeholder:text-[var(--bdv-placeholder)] focus:border-[var(--bdv-accent)] focus:outline-none transition-colors';
  const activeStyle = 'border-[var(--bdv-input-active-border)] bg-[var(--bdv-input-active-bg)] text-[var(--bdv-text)]';
  const idleStyle = 'border-[var(--bdv-input-border)] bg-[var(--bdv-input-bg)] text-[var(--bdv-text)]';

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[var(--bdv-border)] bg-[var(--bdv-surface)] p-3 shadow-[var(--bdv-shadow-card)]">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-[var(--bdv-text)]">Incident Filters</span>
            {activeFilterCount > 0 && (
              <span className="rounded-full bg-[var(--bdv-accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--bdv-accent-text)]">
                {activeFilterCount} active
              </span>
            )}
          </div>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={() => dispatch(setIncidentFilters({ severity: '', status: '', search: '' }))}
              className="text-xs font-medium text-[var(--bdv-accent-text)] hover:text-[var(--bdv-accent-text-hover)] cursor-pointer"
            >
              Clear filters
            </button>
          )}
        </div>

        <div className="grid gap-2.5 md:grid-cols-3">
          <select
            value={filters.severity}
            onChange={(e) => dispatch(setIncidentFilters({ severity: e.target.value }))}
            aria-label="Filter incidents by severity"
            className={`${inputBase} ${filters.severity ? activeStyle : idleStyle}`}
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
            className={`${inputBase} ${filters.status ? activeStyle : idleStyle}`}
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
            className={`${inputBase} ${filters.search ? activeStyle : idleStyle}`}
          />
        </div>
      </div>

      {error && <StateBanner type="error" title="Failed to load incidents" message={error} />}

      <Card
        noPadding
        title="Incidents"
        subtitle={refreshing ? 'Refreshing...' : `${visible.length} incident(s)`}
      >
        {status === 'loading' && items.length === 0 ? (
          <div className="p-6 text-xs text-[var(--bdv-text-muted)]">Loading incidents...</div>
        ) : visible.length === 0 ? (
          <div className="p-6 text-xs text-[var(--bdv-text-muted)]">No incidents found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--bdv-border)] bg-[var(--bdv-table-header-bg)] text-[11px] font-medium text-[var(--bdv-text-muted)] uppercase tracking-wider">
                  <th className="py-2.5 pl-5 pr-3">Incident / Fingerprint</th>
                  <th className="py-2.5 px-3">Severity</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">AI Status</th>
                  <th className="py-2.5 px-3">Count</th>
                  <th className="py-2.5 px-3">First Seen</th>
                  <th className="py-2.5 pl-3 pr-5">Last Seen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--bdv-border-subtle)]">
                {visible.map((inc) => (
                  <tr key={inc.incidentId} className="hover:bg-[var(--bdv-surface-hover)] transition-colors">
                    <td className="py-3 pl-5 pr-3">
                      <Link
                        to={`/incidents/${inc.incidentId}`}
                        className="font-medium text-[var(--bdv-text)] hover:text-[var(--bdv-accent-text)] transition-colors"
                      >
                        {inc.title}
                      </Link>
                      <div className="font-mono text-[11px] text-[var(--bdv-text-subtle)] mt-0.5">
                        fp: {inc.fingerprint || '—'}
                      </div>
                    </td>
                    <td className="py-3 px-3"><StatusBadge value={inc.severity} /></td>
                    <td className="py-3 px-3">
                      <StatusBadge value={inc.status} label={STATUS_LABELS[inc.status] || inc.status} />
                    </td>
                    <td className="py-3 px-3">
                      <StatusBadge value={inc.aiJobStatus || 'unavailable'} />
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-[var(--bdv-text-secondary)]">{inc.occurrenceCount || 1}</td>
                    <td className="py-3 px-3 text-[var(--bdv-text-muted)] tabular-nums whitespace-nowrap">
                      {formatTimestamp(inc.firstSeenAt || inc.createdAt)}
                    </td>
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
    </div>
  );
}
