import { useCallback, useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Card } from '../../components/Card.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { StateBanner } from '../../components/StateBanner.jsx';
import { CopyButton } from '../../components/CopyButton.jsx';
import { loadProjectLogs, setLogFilters } from './logsSlice.js';
import { usePolling } from '../../hooks/usePolling.js';
import { formatTimestamp } from '../../utils/formatters.js';

export function LiveLogsPage() {
  const dispatch = useDispatch();
  const { selectedProjectId } = useSelector((state) => state.projects);
  const { items, nextToken, filters, status, refreshing, error } = useSelector((state) => state.logs);
  const [selectedLog, setSelectedLog] = useState(null);
  const [expandMessage, setExpandMessage] = useState(false);
  const [expandMetadata, setExpandMetadata] = useState(false);

  const fetchLogs = useCallback(
    async (append = false, cursor = null) => {
      if (!selectedProjectId) return;
      await dispatch(
        loadProjectLogs({
          projectId: selectedProjectId,
          append,
          params: {
            service: filters.service,
            level: filters.level,
            incidentId: filters.incidentId,
            limit: 50,
            nextToken: cursor
          }
        })
      );
    },
    [dispatch, selectedProjectId, filters.service, filters.level, filters.incidentId]
  );

  useEffect(() => {
    fetchLogs(false, null);
  }, [fetchLogs]);

  usePolling(() => fetchLogs(false, null), 4000, Boolean(selectedProjectId));

  useEffect(() => {
    setExpandMessage(false);
    setExpandMetadata(false);
  }, [selectedLog?.eventId]);

  const activeFilterCount = [
    filters.service,
    filters.level,
    filters.incidentId,
    filters.search
  ].filter(Boolean).length;

  function handleClearFilters() {
    dispatch(setLogFilters({ service: '', level: '', incidentId: '', search: '' }));
  }

  // Client-side text search on the loaded page (backend does not support full-text search)
  const visibleLogs = filters.search
    ? items.filter((l) =>
        `${l.message} ${l.service} ${l.eventId} ${l.traceId || ''}`
          .toLowerCase()
          .includes(filters.search.toLowerCase())
      )
    : items;

  if (!selectedProjectId) {
    return (
      <StateBanner
        type="empty"
        title="No project selected"
        message="Select a project in the sidebar to stream and filter its logs."
      />
    );
  }

  const inputBase =
    'w-full rounded-lg border px-2.5 py-1.5 text-xs focus:border-purple-600 focus:outline-none transition-colors';
  const activeStyle = 'border-purple-300 bg-purple-50/40 text-zinc-900';
  const idleStyle = 'border-zinc-200 bg-white text-zinc-800';

  const formattedMetadata = JSON.stringify(selectedLog?.metadata || {}, null, 2);
  const deploymentId = selectedLog?.metadata?.deploymentId || selectedLog?.metadata?.version || '—';

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-zinc-200/90 bg-white p-3 shadow-[0_1px_2px_rgba(24,24,27,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-zinc-800">Filters</span>
            {activeFilterCount > 0 && (
              <span className="rounded-full bg-purple-100 px-2 py-0.5 text-[10px] font-semibold text-purple-800">
                {activeFilterCount} active
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden sm:inline text-[11px] text-zinc-400">
              Server: service, severity, incident · Local: text search
            </span>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={handleClearFilters}
                className="text-xs font-medium text-purple-700 hover:text-purple-900 cursor-pointer"
              >
                Clear filters
              </button>
            )}
          </div>
        </div>

        <div className="grid gap-2.5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          <input
            type="text"
            value={filters.service}
            onChange={(e) => dispatch(setLogFilters({ service: e.target.value }))}
            placeholder="Filter by service..."
            aria-label="Filter by service"
            className={`${inputBase} ${filters.service ? activeStyle : idleStyle}`}
          />
          <select
            value={filters.level}
            onChange={(e) => dispatch(setLogFilters({ level: e.target.value }))}
            aria-label="Filter by severity"
            className={`${inputBase} ${filters.level ? activeStyle : idleStyle}`}
          >
            <option value="">All severities</option>
            <option value="debug">debug</option>
            <option value="info">info</option>
            <option value="warn">warn</option>
            <option value="error">error</option>
            <option value="fatal">fatal</option>
          </select>
          <input
            type="text"
            value={filters.incidentId}
            onChange={(e) => dispatch(setLogFilters({ incidentId: e.target.value }))}
            placeholder="Filter by incident ID..."
            aria-label="Filter by incident ID"
            className={`${inputBase} font-mono ${filters.incidentId ? activeStyle : idleStyle}`}
          />
          <input
            type="search"
            value={filters.search}
            onChange={(e) => dispatch(setLogFilters({ search: e.target.value }))}
            placeholder="Search loaded logs..."
            aria-label="Search loaded logs"
            className={`${inputBase} ${filters.search ? activeStyle : idleStyle}`}
          />
        </div>
      </div>

      {error && <StateBanner type="error" title="Failed to load logs" message={error} />}

      <div className="flex flex-col lg:flex-row items-start gap-4">
        <Card
          noPadding
          className="w-full flex-1 min-w-0"
          title="Live Log Stream"
          subtitle={refreshing ? 'Refreshing stream...' : `${visibleLogs.length} event(s) in current view`}
        >
          {status === 'loading' && items.length === 0 ? (
            <div className="p-6 text-xs text-zinc-500">Loading logs...</div>
          ) : visibleLogs.length === 0 ? (
            <div className="p-6 text-xs text-zinc-500">No log events match the current filters.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 bg-[#FAF9F6]/80 text-[11px] font-medium text-zinc-500 uppercase tracking-wider">
                    <th className="py-2.5 pl-4 pr-3 whitespace-nowrap">Timestamp</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Level</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Service</th>
                    <th className="py-2.5 pl-3 pr-4">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {visibleLogs.map((log) => {
                    const isSelected = selectedLog?.eventId === log.eventId;
                    return (
                      <tr
                        key={log.eventId}
                        onClick={() => setSelectedLog(log)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-purple-50/75'
                            : 'hover:bg-zinc-50/90'
                        }`}
                      >
                        <td
                          className={`py-2.5 pl-4 pr-3 whitespace-nowrap font-mono text-[11px] tabular-nums text-zinc-500 ${
                            isSelected ? 'border-l-2 border-l-purple-600' : 'border-l-2 border-l-transparent'
                          }`}
                        >
                          {formatTimestamp(log.timestamp)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <StatusBadge value={log.level} />
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap font-medium text-zinc-800">
                          {log.service}
                        </td>
                        <td
                          title={log.message}
                          className="py-2.5 pl-3 pr-4 font-mono text-[11px] text-zinc-700 truncate max-w-[240px] sm:max-w-md xl:max-w-xl"
                        >
                          {log.message}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {nextToken && (
            <div className="border-t border-zinc-100 px-4 py-3 flex justify-center bg-[#FAF9F6]/50">
              <button
                type="button"
                onClick={() => fetchLogs(true, nextToken)}
                className="rounded-lg border border-zinc-200 bg-white px-3.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer transition-colors"
              >
                Load Older Logs
              </button>
            </div>
          )}
        </Card>

        {selectedLog && (
          <>
            <div
              className="fixed inset-0 z-30 bg-zinc-950/30 lg:hidden"
              onClick={() => setSelectedLog(null)}
              aria-hidden="true"
            />
            <aside
              aria-label="Log Event Detail"
              className="fixed inset-y-0 right-0 z-40 w-full max-w-md bg-white border-l border-zinc-200 shadow-xl overflow-y-auto lg:static lg:z-auto lg:w-[400px] xl:w-[440px] lg:shrink-0 lg:rounded-xl lg:border lg:border-zinc-200/90 lg:shadow-[0_1px_2px_rgba(24,24,27,0.03)]"
            >
              <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-zinc-100 bg-white px-4 py-3.5">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-zinc-900">Log Event Detail</h2>
                  <p className="mt-0.5 font-mono text-[11px] text-zinc-500 truncate">
                    {selectedLog.eventId}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedLog(null)}
                  aria-label="Close"
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 cursor-pointer"
                >
                  Close
                </button>
              </div>

              <div className="p-4 space-y-4 text-xs">
                <dl className="divide-y divide-zinc-100 rounded-lg border border-zinc-200/80 bg-[#FAF9F6]/60 px-3">
                  <div className="py-2 flex items-center justify-between gap-2">
                    <dt className="text-zinc-500">Event ID</dt>
                    <dd className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono text-[11px] text-zinc-800 truncate">{selectedLog.eventId}</span>
                      <CopyButton text={selectedLog.eventId} label="Copy" />
                    </dd>
                  </div>
                  <div className="py-2 flex items-center justify-between gap-2">
                    <dt className="text-zinc-500">Timestamp</dt>
                    <dd className="text-right font-mono text-[11px] tabular-nums text-zinc-800">
                      {formatTimestamp(selectedLog.timestamp)}
                    </dd>
                  </div>
                  <div className="py-2 flex items-center justify-between gap-2">
                    <dt className="text-zinc-500">Severity</dt>
                    <dd><StatusBadge value={selectedLog.level} /></dd>
                  </div>
                  <div className="py-2 flex items-center justify-between gap-2">
                    <dt className="text-zinc-500">Service</dt>
                    <dd className="font-medium text-zinc-800">{selectedLog.service}</dd>
                  </div>
                  <div className="py-2 flex items-center justify-between gap-2">
                    <dt className="text-zinc-500">Source</dt>
                    <dd className="font-mono text-[11px] text-zinc-800">{selectedLog.source}</dd>
                  </div>
                  <div className="py-2 flex items-center justify-between gap-2">
                    <dt className="text-zinc-500">Trace ID</dt>
                    <dd className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono text-[11px] text-zinc-700 truncate">{selectedLog.traceId || '—'}</span>
                      {selectedLog.traceId && <CopyButton text={selectedLog.traceId} label="Copy" />}
                    </dd>
                  </div>
                  <div className="py-2 flex items-center justify-between gap-2">
                    <dt className="text-zinc-500">Request ID</dt>
                    <dd className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono text-[11px] text-zinc-700 truncate">{selectedLog.requestId || '—'}</span>
                      {selectedLog.requestId && <CopyButton text={selectedLog.requestId} label="Copy" />}
                    </dd>
                  </div>
                  <div className="py-2 flex items-center justify-between gap-2">
                    <dt className="text-zinc-500">Deployment ID</dt>
                    <dd className="font-mono text-[11px] text-zinc-700 truncate">{deploymentId}</dd>
                  </div>
                </dl>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="font-medium text-zinc-700">Full Log Message</span>
                    <div className="flex items-center gap-1.5">
                      {selectedLog.message?.length > 160 && (
                        <button
                          type="button"
                          onClick={() => setExpandMessage((v) => !v)}
                          className="text-[11px] font-medium text-purple-700 hover:text-purple-900 cursor-pointer"
                        >
                          {expandMessage ? 'Collapse' : 'Expand'}
                        </button>
                      )}
                      <CopyButton text={selectedLog.message} label="Copy message" />
                    </div>
                  </div>
                  <pre
                    className={`rounded-lg border border-zinc-200 bg-[#FAF9F6] p-3 font-mono text-[11px] text-zinc-800 whitespace-pre-wrap break-words ${
                      expandMessage ? '' : 'max-h-40 overflow-y-auto'
                    }`}
                  >
                    {selectedLog.message}
                  </pre>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="font-medium text-zinc-700">Metadata</span>
                    <div className="flex items-center gap-1.5">
                      {formattedMetadata.length > 180 && (
                        <button
                          type="button"
                          onClick={() => setExpandMetadata((v) => !v)}
                          className="text-[11px] font-medium text-purple-700 hover:text-purple-900 cursor-pointer"
                        >
                          {expandMetadata ? 'Collapse' : 'Expand'}
                        </button>
                      )}
                      <CopyButton text={formattedMetadata} label="Copy JSON" />
                    </div>
                  </div>
                  <pre
                    className={`rounded-lg border border-zinc-200 bg-[#FAF9F6] p-3 font-mono text-[11px] text-zinc-700 overflow-x-auto ${
                      expandMetadata ? '' : 'max-h-48 overflow-y-auto'
                    }`}
                  >
                    {formattedMetadata}
                  </pre>
                </div>
              </div>
            </aside>
          </>
        )}
      </div>
    </div>
  );
}
