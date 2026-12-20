import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { Card } from '../../components/Card.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { StateBanner } from '../../components/StateBanner.jsx';
import { loadProjectAgents } from '../agents/agentsSlice.js';
import { loadProjectLogs } from '../logs/logsSlice.js';
import { formatRelativeTime, formatTimestamp, isStale } from '../../utils/formatters.js';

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
    description: 'CloudWatch Logs subscription (/bug-dejavu/docker) forwarding Docker awslogs to SQS.',
    implemented: true
  }
];

export function SourcesPage() {
  const dispatch = useDispatch();
  const { selectedProjectId } = useSelector((state) => state.projects);
  const { items: agents } = useSelector((state) => state.agents);
  const { items: logs, facets } = useSelector((state) => state.logs);

  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!selectedProjectId) return undefined;
    let cancelled = false;
    const refresh = async () => {
      if (inFlightRef.current || cancelled) return;
      inFlightRef.current = true;
      try {
        await Promise.all([
          dispatch(loadProjectAgents(selectedProjectId)),
          dispatch(loadProjectLogs({ projectId: selectedProjectId, params: { limit: 25 }, ignoreSourceCheck: true }))
        ]);
      } finally {
        inFlightRef.current = false;
      }
    };
    refresh();
    const timer = setInterval(refresh, 10000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [dispatch, selectedProjectId]);

  function getSourceState(def) {
    if (!def.implemented) {
      return {
        status: 'coming soon',
        lastHeartbeat: null,
        heartbeatFreshness: null,
        lastEvent: null,
        detail: null,
        reason: null,
        ingestedCount: 0
      };
    }

    const matchingAgents = agents
      .filter((a) => (a.connectors || []).includes(def.id) || a.connectorHealth?.[def.id])
      .slice()
      .sort((a, b) => {
        const aFreshConnected = !isStale(a.updatedAt || a.timestamp, 90000) && Boolean(a.connectorHealth?.[def.id]?.connected);
        const bFreshConnected = !isStale(b.updatedAt || b.timestamp, 90000) && Boolean(b.connectorHealth?.[def.id]?.connected);
        if (aFreshConnected !== bFreshConnected) return bFreshConnected ? 1 : -1;
        return String(b.updatedAt || b.timestamp || '').localeCompare(String(a.updatedAt || a.timestamp || ''));
      });
    const latestAgent = matchingAgents[0] || null;
    const latestLog = logs.find((l) => l.source === def.id) || null;
    const connHealth = latestAgent?.connectorHealth?.[def.id] || null;
    const computedConn = latestAgent?.computedHealth?.connectors?.[def.id] || null;
    const ingestedCount = facets?.countsBySource?.[def.id] ?? 0;

    if (def.id === 'cloudwatch' && !latestAgent) {
      const cwLogs = logs.filter(
        (l) => l.source === 'cloudwatch' || l.metadata?.provider === 'cloudwatch'
      );
      const cwCount = Math.max(facets?.countsBySource?.cloudwatch ?? 0, cwLogs.length);
      return {
        status: cwCount > 0 ? 'connected' : 'not configured',
        lastHeartbeat: null,
        heartbeatFreshness: cwCount > 0 ? 'Push subscription' : 'Awaiting events',
        lastEvent: cwLogs[0]?.timestamp || null,
        detail: cwLogs[0]?.metadata?.logGroup || '/bug-dejavu/docker',
        reason: null,
        ingestedCount: cwCount
      };
    }

    if (!latestAgent) {
      return {
        status: 'not configured',
        lastHeartbeat: null,
        heartbeatFreshness: 'No heartbeat',
        lastEvent: latestLog?.timestamp || null,
        detail: null,
        reason: null,
        ingestedCount
      };
    }

    const hbTime = latestAgent.updatedAt || latestAgent.timestamp;
    const hbStale = latestAgent.computedHealth ? latestAgent.computedHealth.stale : !hbTime || isStale(hbTime, 90000);
    const isSourceConnected = computedConn
      ? computedConn.connected
      : connHealth
        ? Boolean(connHealth.connected)
        : (latestAgent.connectors || []).includes(def.id);
    const connected = isSourceConnected && !hbStale;

    let reason = null;
    if (hbStale) {
      reason = 'Agent heartbeat stale (>90s)';
    } else if (!isSourceConnected) {
      reason = computedConn?.reason || connHealth?.lastError || 'Connector reporting disconnected';
    }

    let detail = null;
    if (def.id === 'docker' && connHealth) {
      detail = `${connHealth.attachedContainers ?? 0} running container(s)`;
    } else if (def.id === 'railway' && connHealth?.activeDeployment) {
      detail = `${connHealth.projectName || 'Railway'} (${connHealth.activeDeployment.status || 'active'})`;
    }

    return {
      status: connected ? 'connected' : 'disconnected',
      lastHeartbeat: hbTime,
      heartbeatFreshness: hbStale ? `Stale (${formatRelativeTime(hbTime)})` : `Fresh (${formatRelativeTime(hbTime)})`,
      lastEvent: connHealth?.lastCollectionAt || latestLog?.timestamp || null,
      detail,
      reason,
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
                {state.heartbeatFreshness && (
                  <div className="py-2 flex items-center justify-between gap-2">
                    <dt className="text-[var(--bdv-text-muted)]">Heartbeat Freshness</dt>
                    <dd className="text-[var(--bdv-text-secondary)] tabular-nums">{state.heartbeatFreshness}</dd>
                  </div>
                )}
                <div className="py-2 flex items-center justify-between gap-2">
                  <dt className="text-[var(--bdv-text-muted)]">Last Event Received</dt>
                  <dd className="text-[var(--bdv-text-secondary)] tabular-nums">{formatTimestamp(state.lastEvent)}</dd>
                </div>
              </dl>
              {state.reason && (
                <p className="mt-2 text-[11px] text-rose-600 truncate" title={state.reason}>
                  {state.reason}
                </p>
              )}
              {def.implemented && selectedProjectId && (
                <div className="mt-3 pt-2.5 border-t border-[var(--bdv-border-subtle)]">
                  <Link
                    to={`/logs?source=${def.id === 'cloudwatch' ? 'docker' : def.id}`}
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
