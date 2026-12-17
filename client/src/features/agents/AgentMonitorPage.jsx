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
        title="Agent Monitor"
        subtitle={refreshing ? 'Refreshing...' : `${agents.length} agent(s) reported`}
      >
        {status === 'loading' && agents.length === 0 ? (
          <p className="text-xs text-zinc-500">Loading agent heartbeats...</p>
        ) : agents.length === 0 ? (
          <p className="text-xs text-zinc-500">
            No agent heartbeats recorded for this project yet. Start the collector agent with{' '}
            <code className="text-indigo-600">npm run dev:agent</code>.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-200 text-zinc-500">
                  <th className="pb-2 font-medium">Agent ID</th>
                  <th className="pb-2 font-medium">Project</th>
                  <th className="pb-2 font-medium">Connectors</th>
                  <th className="pb-2 font-medium">Status</th>
                  <th className="pb-2 font-medium">Connection Health</th>
                  <th className="pb-2 font-medium">Last Heartbeat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {agents.map((agent) => {
                  const hbTime = agent.updatedAt || agent.timestamp;
                  const stale = isStale(hbTime, 90000);
                  return (
                    <tr key={agent.agentId} className="hover:bg-zinc-50">
                      <td className="py-2.5 pr-3 font-mono font-medium text-zinc-900">
                        {agent.agentId}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-zinc-600">{agent.projectId}</td>
                      <td className="py-2.5 pr-3 font-mono text-zinc-700">
                        {(agent.connectors || []).join(', ') || 'none'}
                      </td>
                      <td className="py-2.5 pr-3"><StatusBadge value={agent.status} /></td>
                      <td className="py-2.5 pr-3">
                        <StatusBadge
                          value={stale ? 'disconnected' : 'connected'}
                          label={stale ? 'Stale (>90s)' : 'Healthy'}
                        />
                      </td>
                      <td className="py-2.5 text-zinc-500">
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
