import { useCallback, useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Card } from '../../components/Card.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { StateBanner } from '../../components/StateBanner.jsx';
import { loadProjectAgents } from './agentsSlice.js';
import { usePolling } from '../../hooks/usePolling.js';
import { formatRelativeTime, formatTimestamp, isStale } from '../../utils/formatters.js';

export function AgentMonitorPage() {
  const dispatch = useDispatch();
  const { selectedProjectId } = useSelector((state) => state.projects);
  const { items: agents, status, refreshing, error } = useSelector((state) => state.agents);

  const fetchAgents = useCallback(async () => {
    if (!selectedProjectId) return;
    await dispatch(loadProjectAgents(selectedProjectId));
  }, [dispatch, selectedProjectId]);

  useEffect(() => {
    fetchAgents();
  }, [fetchAgents]);

  usePolling(fetchAgents, 10000, Boolean(selectedProjectId));

  if (!selectedProjectId) {
    return (
      <StateBanner
        type="empty"
        title="No project selected"
        message="Select a project in the sidebar to monitor connected log collector agents."
      />
    );
  }

  return (
    <div className="space-y-4">
      {error && <StateBanner type="error" title="Failed to load agents" message={error} />}

      <Card
        noPadding
        title="Agent Monitor"
        subtitle={refreshing ? 'Refreshing...' : `${agents.length} agent(s) reported`}
      >
        {status === 'loading' && agents.length === 0 ? (
          <div className="p-6 text-xs text-[var(--bdv-text-muted)]">Loading agent heartbeats...</div>
        ) : agents.length === 0 ? (
          <div className="p-6 text-xs text-[var(--bdv-text-muted)]">
            No agent heartbeats recorded for this project yet. Start the collector agent with{' '}
            <code className="font-mono text-[var(--bdv-accent-text)]">npm run dev:agent</code>.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--bdv-border)] bg-[var(--bdv-table-header-bg)] text-[11px] font-medium text-[var(--bdv-text-muted)] uppercase tracking-wider">
                  <th className="py-2.5 pl-5 pr-3">Agent ID</th>
                  <th className="py-2.5 px-3">Project</th>
                  <th className="py-2.5 px-3">Connectors</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Connection Health</th>
                  <th className="py-2.5 pl-3 pr-5">Last Heartbeat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--bdv-border-subtle)]">
                {agents.map((agent) => {
                  const hbTime = agent.updatedAt || agent.timestamp;
                  const stale = agent.computedHealth ? agent.computedHealth.stale : isStale(hbTime, 90000);
                  const healthState = agent.computedHealth?.state || (stale ? 'disconnected' : agent.status);
                  const healthLabel =
                    healthState === 'connected'
                      ? 'Connected'
                      : healthState === 'degraded'
                        ? 'Degraded'
                        : healthState === 'unknown'
                          ? 'Unknown'
                          : 'Disconnected (Stale >90s)';
                  return (
                    <tr key={agent.agentId} className="hover:bg-[var(--bdv-surface-hover)] transition-colors">
                      <td className="py-3 pl-5 pr-3 font-mono font-medium text-[var(--bdv-text)]">
                        {agent.agentId}
                      </td>
                      <td className="py-3 px-3 font-mono text-[var(--bdv-text-muted)]">{agent.projectId}</td>
                      <td className="py-3 px-3 font-mono text-[var(--bdv-text-secondary)]">
                        {(agent.connectors || []).join(', ') || 'none'}
                      </td>
                      <td className="py-3 px-3"><StatusBadge value={healthState} /></td>
                      <td className="py-3 px-3">
                        <StatusBadge
                          value={healthState}
                          label={healthLabel}
                        />
                      </td>
                      <td className="py-3 pl-3 pr-5 text-[var(--bdv-text-muted)] tabular-nums whitespace-nowrap">
                        {formatTimestamp(hbTime)} ({formatRelativeTime(hbTime)})
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
