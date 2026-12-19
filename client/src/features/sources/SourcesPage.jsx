import { useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Card } from '../../components/Card.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { StateBanner } from '../../components/StateBanner.jsx';
import { loadProjectAgents } from '../agents/agentsSlice.js';
import { loadProjectLogs } from '../logs/logsSlice.js';
import { formatTimestamp, isStale } from '../../utils/formatters.js';

const SOURCE_DEFINITIONS = [
  {
    id: 'docker',
    name: 'Docker',
    description: 'Local Docker daemon socket/named pipe collector via Dockerode.',
    implemented: true
  },
  {
    id: 'railway',
    name: 'Railway',
    description: 'Railway GraphQL deployment log connector (requires RAILWAY_API_TOKEN).',
    implemented: true
  },
  {
    id: 'cloudwatch',
    name: 'AWS CloudWatch',
    description: 'CloudWatch Logs group subscriber (interface stub prepared in agent).',
    implemented: false
  }
];

export function SourcesPage() {
  const dispatch = useDispatch();
  const { selectedProjectId } = useSelector((state) => state.projects);
  const { items: agents } = useSelector((state) => state.agents);
  const { items: logs } = useSelector((state) => state.logs);

  useEffect(() => {
    if (selectedProjectId) {
      dispatch(loadProjectAgents(selectedProjectId));
      dispatch(loadProjectLogs({ projectId: selectedProjectId, params: { limit: 25 } }));
    }
  }, [dispatch, selectedProjectId]);

  function getSourceState(def) {
    if (!def.implemented) {
      return { status: 'coming soon', lastHeartbeat: null, lastEvent: null };
    }

    const matchingAgents = agents.filter(
      (a) => (a.connectors || []).includes(def.id) || a.connectorHealth?.[def.id]
    );
    const latestAgent = matchingAgents[0] || null;
    const latestLog = logs.find((l) => l.source === def.id) || null;
    const connHealth = latestAgent?.connectorHealth?.[def.id] || null;

    if (!latestAgent) {
      return {
        status: 'not configured',
        lastHeartbeat: null,
        lastEvent: latestLog?.timestamp || null
      };
    }

    const hbTime = latestAgent.updatedAt || latestAgent.timestamp;
    const isSourceConnected = connHealth ? connHealth.connected : (latestAgent.connectors || []).includes(def.id);
    const connected = isSourceConnected && latestAgent.status === 'healthy' && !isStale(hbTime, 90000);

    return {
      status: connected ? 'connected' : 'disconnected',
      lastHeartbeat: hbTime,
      lastEvent: connHealth?.lastCollectionAt || latestLog?.timestamp || null
    };
  }

  return (
    <div className="space-y-6">
      <StateBanner
        type="info"
        title="Source Status Derived from Live Agent Heartbeats"
        message="Dedicated source CRUD endpoints are not yet implemented. Connection status reflects real agent heartbeats and observed log events."
      />

      <div className="grid gap-4 md:grid-cols-3">
        {SOURCE_DEFINITIONS.map((def) => {
          const state = getSourceState(def);
          return (
            <Card
              key={def.id}
              title={def.name}
              subtitle={def.description}
              action={<StatusBadge value={state.status} />}
            >
              <dl className="divide-y divide-[var(--bdv-border-subtle)] -my-1 text-xs">
                <div className="py-2 flex items-center justify-between gap-2">
                  <dt className="text-[var(--bdv-text-muted)]">Project</dt>
                  <dd className="font-mono text-[11px] text-[var(--bdv-text-secondary)] truncate">{selectedProjectId || '—'}</dd>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <dt className="text-[var(--bdv-text-muted)]">Last Heartbeat</dt>
                  <dd className="text-[var(--bdv-text-secondary)] tabular-nums">{formatTimestamp(state.lastHeartbeat)}</dd>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <dt className="text-[var(--bdv-text-muted)]">Last Event Received</dt>
                  <dd className="text-[var(--bdv-text-secondary)] tabular-nums">{formatTimestamp(state.lastEvent)}</dd>
                </div>
              </dl>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
