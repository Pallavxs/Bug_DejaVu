import { useEffect } from 'react';
import { Link } from 'react-router-dom';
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
  const { items: logs, facets } = useSelector((state) => state.logs);

  useEffect(() => {
    if (selectedProjectId) {
      dispatch(loadProjectAgents(selectedProjectId));
      dispatch(loadProjectLogs({ projectId: selectedProjectId, params: { limit: 25 }, ignoreSourceCheck: true }));
    }
  }, [dispatch, selectedProjectId]);

  function getSourceState(def) {
    if (!def.implemented) {
      return { status: 'coming soon', lastHeartbeat: null, lastEvent: null, detail: null, ingestedCount: 0 };
    }

    const matchingAgents = agents.filter(
      (a) => (a.connectors || []).includes(def.id) || a.connectorHealth?.[def.id]
    );
    const latestAgent = matchingAgents[0] || null;
    const latestLog = logs.find((l) => l.source === def.id) || null;
    const connHealth = latestAgent?.connectorHealth?.[def.id] || null;
    const ingestedCount = facets?.countsBySource?.[def.id] ?? 0;

    if (!latestAgent) {
      return {
        status: 'not configured',
        lastHeartbeat: null,
        lastEvent: latestLog?.timestamp || null,
        detail: null,
        ingestedCount
      };
    }

    const hbTime = latestAgent.updatedAt || latestAgent.timestamp;
    const isSourceConnected = connHealth ? connHealth.connected : (latestAgent.connectors || []).includes(def.id);
    const connected = isSourceConnected && latestAgent.status === 'healthy' && !isStale(hbTime, 90000);

    let detail = null;
    if (def.id === 'docker' && connHealth) {
      detail = `${connHealth.attachedContainers ?? 0} running container(s)`;
    } else if (def.id === 'railway' && connHealth?.activeDeployment) {
      detail = `${connHealth.projectName || 'Railway'} (${connHealth.activeDeployment.status || 'active'})`;
    }

    return {
      status: connected ? 'connected' : 'disconnected',
      lastHeartbeat: hbTime,
      lastEvent: connHealth?.lastCollectionAt || latestLog?.timestamp || null,
      detail,
      ingestedCount
    };
  }

  return (
    <div className="space-y-6">
      <StateBanner
        type="info"
        title="Independent Log Sources Derived from Live Agent Heartbeats"
        message="Docker and Railway connectors run independently. If one source disconnects, the remaining source continues ingesting and streaming."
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
                {state.detail && (
                  <div className="py-2 flex items-center justify-between gap-2">
                    <dt className="text-[var(--bdv-text-muted)]">Active Scope</dt>
                    <dd className="text-[var(--bdv-text-secondary)] truncate">{state.detail}</dd>
                  </div>
                )}
                <div className="py-2 flex items-center justify-between gap-2">
                  <dt className="text-[var(--bdv-text-muted)]">Stored Logs</dt>
                  <dd className="font-mono text-[var(--bdv-text-secondary)] tabular-nums">{state.ingestedCount}</dd>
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
              {def.implemented && selectedProjectId && (
                <div className="mt-3 pt-2.5 border-t border-[var(--bdv-border-subtle)]">
                  <Link
                    to={`/logs?source=${def.id}`}
                    className="text-xs font-medium text-[var(--bdv-accent-text)] hover:text-[var(--bdv-accent-text-hover)]"
                  >
                    View {def.name} live logs →
                  </Link>
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
