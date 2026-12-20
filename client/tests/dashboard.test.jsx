import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { createAppStore } from '../src/store/index.js';
import { AppRoutes } from '../src/App.jsx';
import { AnalysisResultPanel } from '../src/features/investigations/AnalysisResultPanel.jsx';
import { usePolling } from '../src/hooks/usePolling.js';

afterEach(() => {
  cleanup();
});

function createFetchMock(routes = {}) {
  return async (url, options = {}) => {
    const pathname = new URL(url).pathname;
    const method = (options.method || 'GET').toUpperCase();
    const key = `${method} ${pathname}`;

    if (routes[key]) {
      const res = typeof routes[key] === 'function' ? await routes[key](url, options) : routes[key];
      const status = res.status || 200;
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => res.body
      };
    }

    return {
      ok: true,
      status: 200,
      json: async () => ({})
    };
  };
}

function renderApp(initialEntries = ['/'], fetchMock = createFetchMock()) {
  globalThis.fetch = fetchMock;
  const store = createAppStore();
  return {
    store,
    ...render(
      <Provider store={store}>
        <MemoryRouter initialEntries={initialEntries}>
          <AppRoutes />
        </MemoryRouter>
      </Provider>
    )
  };
}

describe('Phase 4: Frontend Dashboard & Live System Integration', () => {
  it('renders sidebar navigation with all 8 routes and navigates between pages', async () => {
    globalThis.fetch = createFetchMock({
      'GET /v1/health': { body: { status: 'ok', service: 'btm-backend', environment: 'development', subsystems: {} } },
      'GET /v1/projects': { body: { projects: [], count: 0 } }
    });

    renderApp(['/']);

    for (const label of [
      'Overview',
      'Projects',
      'Sources',
      'Live Logs',
      'Incidents',
      'AI Investigations',
      'Agent Monitor',
      'Settings'
    ]) {
      assert.ok(screen.getAllByText(label).length >= 1, `Missing nav link: ${label}`);
    }

    fireEvent.click(screen.getByText('Sources'));
    await waitFor(() => {
      assert.ok(screen.getByText('Docker'));
      assert.ok(screen.getByText('Railway'));
      assert.ok(screen.getByText('AWS CloudWatch'));
    });
  });

  it('renders Dashboard overview metrics and recent incidents from backend data', async () => {
    const fetchMock = createFetchMock({
      'GET /v1/health': { body: { status: 'ok', service: 'btm-backend', environment: 'development', subsystems: { sqsLogQueue: 'local-fallback' } } },
      'GET /v1/projects': { body: { projects: [{ projectId: 'p1', name: 'Core API', environment: 'production' }], count: 1 } },
      'GET /v1/projects/p1/incidents': {
        body: {
          incidents: [
            {
              incidentId: 'inc-1',
              projectId: 'p1',
              service: 'payments',
              title: 'payments: Timeout calling Stripe',
              severity: 'fatal',
              status: 'open',
              occurrenceCount: 4,
              firstSeenAt: '2026-12-17T10:00:00.000Z',
              lastSeenAt: '2026-12-17T10:05:00.000Z'
            }
          ],
          count: 1
        }
      },
      'GET /v1/projects/p1/logs': {
        body: {
          logs: [{ eventId: 'e1', service: 'payments', level: 'error', message: 'Timeout', timestamp: '2026-12-17T10:05:00.000Z', source: 'docker' }],
          count: 1
        }
      },
      'GET /v1/projects/p1/agents': {
        body: { agents: [{ agentId: 'agent-1', projectId: 'p1', status: 'healthy', connectors: ['docker'], updatedAt: new Date().toISOString() }], count: 1 }
      }
    });

    renderApp(['/'], fetchMock);

    await waitFor(() => {
      assert.ok(screen.getByText('payments: Timeout calling Stripe'));
      assert.ok(screen.getByText('1/1 online'));
    });
  });

  it('loads and creates projects on ProjectsPage', async () => {
    const fetchMock = createFetchMock({
      'GET /v1/health': { body: { status: 'ok', subsystems: {} } },
      'GET /v1/projects': { body: { projects: [{ projectId: 'p1', name: 'Existing App', environment: 'development', createdAt: '2026-12-17T10:00:00.000Z' }], count: 1 } },
      'POST /v1/projects': (_url, opts) => {
        const parsed = JSON.parse(opts.body);
        return {
          status: 201,
          body: { projectId: 'p2', name: parsed.name, environment: parsed.environment, createdAt: '2026-12-17T11:00:00.000Z' }
        };
      }
    });

    renderApp(['/projects'], fetchMock);

    await waitFor(() => {
      assert.ok(screen.getAllByText('Existing App').length >= 1);
    });

    fireEvent.click(screen.getByText('New Project'));
    fireEvent.change(screen.getByLabelText('Project Name *'), { target: { value: 'Billing Service' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Project' }));

    await waitFor(() => {
      assert.ok(screen.getAllByText('Billing Service').length >= 1);
    });
  });

  it('loads logs safely as plain text and applies filters on LiveLogsPage', async () => {
    const fetchMock = createFetchMock({
      'GET /v1/health': { body: { status: 'ok', subsystems: {} } },
      'GET /v1/projects': { body: { projects: [{ projectId: 'p1', name: 'Core', environment: 'dev' }], count: 1 } },
      'GET /v1/projects/p1/logs': (url) => {
        const level = new URL(url).searchParams.get('level');
        const all = [
          { eventId: 'e1', service: 'auth', level: 'error', message: '<script>alert(1)</script> DB failed', timestamp: '2026-12-17T10:00:00.000Z', source: 'docker' },
          { eventId: 'e2', service: 'web', level: 'info', message: 'Healthy ping', timestamp: '2026-12-17T10:01:00.000Z', source: 'docker' }
        ];
        const filtered = level ? all.filter((l) => l.level === level) : all;
        return { body: { logs: filtered, count: filtered.length, nextToken: null } };
      }
    });

    renderApp(['/logs'], fetchMock);

    await waitFor(() => {
      assert.ok(screen.getByText('<script>alert(1)</script> DB failed'));
    });

    fireEvent.change(screen.getByLabelText('Filter by severity'), { target: { value: 'error' } });

    await waitFor(() => {
      assert.equal(screen.queryByText('Healthy ping'), null);
      assert.ok(screen.getByText('<script>alert(1)</script> DB failed'));
    });
  });

  it('supports backend source tabs (All Sources, Docker, Railway), rich source badges, and live SSE updates', async () => {
    const requestedUrls = [];
    const createdStreams = [];

    class MockEventSource {
      constructor(url) {
        this.url = url;
        this.listeners = new Map();
        this.closed = false;
        createdStreams.push(this);
        queueMicrotask(() => {
          this.emit('connected', { connectedAt: new Date().toISOString() });
        });
      }
      addEventListener(name, cb) {
        if (!this.listeners.has(name)) this.listeners.set(name, new Set());
        this.listeners.get(name).add(cb);
      }
      emit(name, payload) {
        for (const cb of this.listeners.get(name) || []) {
          cb({ data: JSON.stringify(payload) });
        }
      }
      close() {
        this.closed = true;
      }
    }

    const prevEventSource = globalThis.EventSource;
    globalThis.EventSource = MockEventSource;

    try {
      const logsDataset = [
        {
          eventId: 'evt-doc-live-1',
          projectId: 'p1',
          source: 'docker',
          service: 'thronet-server',
          containerId: '09f35b21ed9c',
          containerName: 'thronet-server',
          stream: 'stdout',
          level: 'warn',
          message: 'Redis Cluster mode active',
          timestamp: '2026-12-20T10:00:00.000Z',
          metadata: { containerName: 'thronet-server', containerId: '09f35b21ed9c', stream: 'stdout' }
        },
        {
          eventId: 'evt-rw-live-1',
          projectId: 'p1',
          source: 'railway',
          service: 'terrific-youthfulness',
          projectName: 'refreshing-alignment',
          deploymentId: '5c99f442-b155',
          deploymentStatus: 'SUCCESS',
          level: 'error',
          message: 'Railway socket timeout',
          timestamp: '2026-12-20T10:01:00.000Z',
          metadata: {
            projectName: 'refreshing-alignment',
            deploymentId: '5c99f442-b155',
            deploymentStatus: 'SUCCESS'
          }
        }
      ];

      const fetchMock = createFetchMock({
        'GET /v1/health': { body: { status: 'ok', subsystems: {} } },
        'GET /v1/projects': { body: { projects: [{ projectId: 'p1', name: 'Core', environment: 'dev' }], count: 1 } },
        'GET /v1/projects/p1/agents': {
          body: {
            agents: [
              {
                agentId: 'agent-1',
                projectId: 'p1',
                status: 'healthy',
                connectors: ['docker', 'railway'],
                connectorHealth: {
                  docker: { connected: true, attachedContainers: 4 },
                  railway: { connected: true, activeDeployment: { id: '5c99f442', status: 'SUCCESS' } }
                },
                updatedAt: new Date().toISOString()
              }
            ],
            count: 1
          }
        },
        'GET /v1/projects/p1/logs': (url) => {
          requestedUrls.push(url);
          const sp = new URL(url).searchParams;
          const src = sp.get('source');
          const filtered = src ? logsDataset.filter((l) => l.source === src) : logsDataset;
          return {
            body: {
              logs: filtered,
              count: filtered.length,
              nextToken: null,
              facets: {
                countsBySource: { all: 2, docker: 1, railway: 1, cloudwatch: 0 },
                sources: ['docker', 'railway'],
                services: [
                  { name: 'thronet-server', source: 'docker', count: 1 },
                  { name: 'terrific-youthfulness', source: 'railway', count: 1 }
                ],
                containers: [{ containerId: '09f35b21ed9c', containerName: 'thronet-server', service: 'thronet-server', count: 1 }],
                deployments: [{ deploymentId: '5c99f442-b155', service: 'terrific-youthfulness', count: 1 }]
              }
            }
          };
        }
      });

      renderApp(['/logs'], fetchMock);

      await waitFor(() => {
        assert.ok(screen.getByText('Redis Cluster mode active'));
        assert.ok(screen.getByText('Railway socket timeout'));
      });

      // Verify distinct source badges and metadata rendered
      assert.ok(screen.getByText('ID:09f35b21ed9c'));
      assert.ok(screen.getByText('Deploy:5c99f442'));
      assert.ok(screen.getByText('refreshing-alignment / terrific-youthfulness'));

      // Switch to Docker tab -> triggers backend ?source=docker query and SSE stream
      fireEvent.click(screen.getByRole('tab', { name: /Docker/i }));

      await waitFor(() => {
        assert.equal(screen.queryByText('Railway socket timeout'), null);
        assert.ok(screen.getByText('Redis Cluster mode active'));
      });
      assert.ok(requestedUrls.some((u) => new URL(u).searchParams.get('source') === 'docker'));
      assert.ok(createdStreams.some((s) => new URL(s.url).searchParams.get('source') === 'docker'));

      // Push live SSE Docker log without page refresh
      const activeStream = createdStreams[createdStreams.length - 1];
      activeStream.emit('log', {
        eventId: 'evt-doc-streamed-2',
        projectId: 'p1',
        source: 'docker',
        service: 'redis-node-1',
        containerId: '30f4ddddd0f1',
        containerName: 'redis-node-1',
        stream: 'stdout',
        level: 'info',
        message: 'AOF appendonly file opened',
        timestamp: '2026-12-20T10:02:00.000Z',
        metadata: { containerName: 'redis-node-1', containerId: '30f4ddddd0f1', stream: 'stdout' }
      });

      await waitFor(() => {
        assert.ok(screen.getByText('AOF appendonly file opened'));
      });

      // Switch to Railway tab -> triggers backend ?source=railway query
      fireEvent.click(screen.getByRole('tab', { name: /Railway/i }));

      await waitFor(() => {
        assert.equal(screen.queryByText('Redis Cluster mode active'), null);
        assert.ok(screen.getByText('Railway socket timeout'));
      });
      assert.ok(requestedUrls.some((u) => new URL(u).searchParams.get('source') === 'railway'));

      // Verify fixed viewport shell & log-events-only scroll container
      const scrollContainer = screen.getByTestId('log-events-scroll');
      assert.ok(scrollContainer.className.includes('overflow-y-auto'));
      const mainEl = scrollContainer.closest('main');
      assert.ok(mainEl.className.includes('overflow-hidden'));
    } finally {
      globalThis.EventSource = prevEventSource;
    }
  });

  it('prevents stale All Sources responses or mismatched SSE events from leaking into Docker tab', async () => {
    const createdStreams = [];
    class MockEventSource {
      constructor(url) {
        this.url = url;
        this.listeners = new Map();
        createdStreams.push(this);
        queueMicrotask(() => this.emit('connected', {}));
      }
      addEventListener(name, cb) {
        if (!this.listeners.has(name)) this.listeners.set(name, new Set());
        this.listeners.get(name).add(cb);
      }
      emit(name, payload) {
        for (const cb of this.listeners.get(name) || []) {
          cb({ data: JSON.stringify(payload) });
        }
      }
      close() {}
    }

    const prevEventSource = globalThis.EventSource;
    globalThis.EventSource = MockEventSource;

    let resolveSlowAll;
    const slowAllPromise = new Promise((r) => {
      resolveSlowAll = r;
    });

    try {
      const fetchMock = createFetchMock({
        'GET /v1/health': { body: { status: 'ok', subsystems: {} } },
        'GET /v1/projects': { body: { projects: [{ projectId: 'p1', name: 'Core', environment: 'dev' }], count: 1 } },
        'GET /v1/projects/p1/agents': { body: { agents: [], count: 0 } },
        'GET /v1/projects/p1/logs': async (url) => {
          const src = new URL(url).searchParams.get('source');
          if (!src) {
            await slowAllPromise;
            return {
              body: {
                logs: [
                  {
                    eventId: 'evt-stale-rw',
                    projectId: 'p1',
                    source: 'railway',
                    service: 'terrific-youthfulness',
                    level: 'info',
                    message: 'Stale Railway event',
                    timestamp: '2026-12-20T10:00:00.000Z'
                  }
                ],
                count: 1,
                facets: { countsBySource: { all: 1, docker: 0, railway: 1, cloudwatch: 0 }, sources: ['railway'], services: [], containers: [], deployments: [] }
              }
            };
          }
          return {
            body: {
              logs: [
                {
                  eventId: 'evt-fast-doc',
                  projectId: 'p1',
                  source: 'docker',
                  service: 'redis-node-1',
                  containerId: '30f4ddddd0f1',
                  containerName: 'redis-node-1',
                  level: 'info',
                  message: 'Fast Docker event',
                  timestamp: '2026-12-20T10:01:00.000Z'
                }
              ],
              count: 1,
              facets: { countsBySource: { all: 2, docker: 1, railway: 1, cloudwatch: 0 }, sources: ['docker', 'railway'], services: [], containers: [], deployments: [] }
            }
          };
        }
      });

      renderApp(['/logs'], fetchMock);

      // Immediately switch to Docker while All Sources request is still pending
      await waitFor(() => {
        assert.ok(screen.getByRole('tab', { name: /Docker/i }));
      });
      fireEvent.click(screen.getByRole('tab', { name: /Docker/i }));

      await waitFor(() => {
        assert.ok(screen.getByText('Fast Docker event'));
      });

      // Now resolve the slow All Sources response and emit a mismatched Railway SSE event
      resolveSlowAll();
      await new Promise((r) => setTimeout(r, 30));

      const activeStream = createdStreams[createdStreams.length - 1];
      activeStream.emit('log', {
        eventId: 'evt-sse-leak-rw',
        projectId: 'p1',
        source: 'railway',
        service: 'terrific-youthfulness',
        level: 'info',
        message: 'Leaked SSE Railway event',
        timestamp: '2026-12-20T10:02:00.000Z'
      });

      await new Promise((r) => setTimeout(r, 30));
      assert.equal(screen.queryByText('Stale Railway event'), null);
      assert.equal(screen.queryByText('Leaked SSE Railway event'), null);
      assert.ok(screen.getByText('Fast Docker event'));
    } finally {
      globalThis.EventSource = prevEventSource;
    }
  });

  it('renders Incidents list, Incident detail, and AI analysis safely', async () => {
    const fetchMock = createFetchMock({
      'GET /v1/health': { body: { status: 'ok', subsystems: {} } },
      'GET /v1/projects': { body: { projects: [{ projectId: 'p1', name: 'Core', environment: 'dev' }], count: 1 } },
      'GET /v1/projects/p1/incidents': {
        body: {
          incidents: [
            {
              incidentId: 'inc-9',
              projectId: 'p1',
              service: 'auth',
              title: 'auth: Redis down',
              severity: 'error',
              status: 'analyzed',
              aiJobStatus: 'completed',
              occurrenceCount: 2,
              fingerprint: 'fp-redis'
            }
          ],
          count: 1
        }
      },
      'GET /v1/incidents/inc-9': {
        body: {
          incidentId: 'inc-9',
          projectId: 'p1',
          service: 'auth',
          title: 'auth: Redis down',
          severity: 'error',
          status: 'analyzed',
          aiJobStatus: 'completed',
          occurrenceCount: 2,
          fingerprint: 'fp-redis',
          relatedEventIds: ['evt-1']
        }
      },
      'GET /v1/incidents/inc-9/analysis-results': {
        body: {
          incidentId: 'inc-9',
          latest: {
            incidentId: 'inc-9',
            summary: 'Redis socket unreachable.',
            probableRootCause: {
              statement: 'Redis container restarted',
              confidence: 'high',
              reasoning: 'ECONNREFUSED in auth logs'
            },
            evidence: [{ eventId: 'evt-1', excerpt: 'ECONNREFUSED' }],
            suggestedFixes: ['Check Redis container health'],
            relatedServices: ['auth', 'redis'],
            limitations: ['No host metrics provided'],
            model: 'qwen2.5-coder:3b',
            generatedAt: '2026-12-17T10:05:00.000Z'
          }
        }
      }
    });

    renderApp(['/incidents'], fetchMock);

    await waitFor(() => {
      assert.ok(screen.getByText('auth: Redis down'));
    });

    fireEvent.click(screen.getByText('auth: Redis down'));

    await waitFor(() => {
      assert.ok(screen.getByText('Redis socket unreachable.'));
      assert.ok(screen.getByText('Redis container restarted'));
      assert.ok(screen.getByText('Check Redis container health'));
    });
  });

  it('displays loading, empty, and API error states accurately', async () => {
    // Error state
    const failingFetch = async () => {
      throw new Error('Backend unreachable');
    };
    renderApp(['/projects'], failingFetch);

    await waitFor(() => {
      assert.ok(screen.getByText('Error loading projects'));
      assert.ok(screen.getByText('Backend unreachable'));
    });

    cleanup();

    // Analysis unavailable state
    render(<AnalysisResultPanel analysis={null} status="succeeded" error={null} />);
    assert.ok(screen.getByText(/Analysis unavailable/));
  });

  it('cleans up polling timers on unmount without overlapping ticks', async () => {
    let calls = 0;
    function PollingHarness() {
      usePolling(
        async () => {
          calls += 1;
        },
        30,
        true
      );
      return <div>polling</div>;
    }

    const { unmount } = render(<PollingHarness />);
    await new Promise((r) => setTimeout(r, 80));
    const countBeforeUnmount = calls;
    assert.ok(countBeforeUnmount >= 1);

    unmount();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(calls, countBeforeUnmount);
  });

  it('switches light, dark, and system themes, persists to localStorage, and syncs top bar with Settings', async () => {
    window.localStorage.removeItem('bdv-theme');
    let darkMatches = false;
    const listeners = new Set();
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = (query) => ({
      matches: query === '(prefers-color-scheme: dark)' ? darkMatches : false,
      media: query,
      addEventListener: (_event, cb) => listeners.add(cb),
      removeEventListener: (_event, cb) => listeners.delete(cb)
    });

    try {
      const fetchMock = createFetchMock({
        'GET /v1/health': { body: { status: 'ok', service: 'btm-backend', environment: 'development', subsystems: {} } },
        'GET /v1/projects': { body: { projects: [], count: 0 } }
      });

      renderApp(['/settings'], fetchMock);

      // Default is system -> light
      assert.equal(document.documentElement.getAttribute('data-theme'), 'light');

      // Live OS change to dark while in system mode
      darkMatches = true;
      for (const cb of listeners) cb({ matches: true });
      await waitFor(() => {
        assert.equal(document.documentElement.getAttribute('data-theme'), 'dark');
      });

      // Switch via top-bar ThemeToggle to Light
      const toggle = screen.getByRole('button', { name: /Switch theme/i });
      fireEvent.click(toggle);
      fireEvent.click(screen.getByRole('menuitemradio', { name: 'Light' }));

      await waitFor(() => {
        assert.equal(document.documentElement.getAttribute('data-theme'), 'light');
        assert.equal(window.localStorage.getItem('bdv-theme'), 'light');
      });

      // Sync check on Settings radiogroup
      const lightRadio = screen.getByRole('radio', { name: 'Light' });
      assert.equal(lightRadio.getAttribute('aria-checked'), 'true');

      // Switch via Settings radiogroup to Dark
      fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
      await waitFor(() => {
        assert.equal(document.documentElement.getAttribute('data-theme'), 'dark');
        assert.equal(window.localStorage.getItem('bdv-theme'), 'dark');
      });

      // Top-bar toggle aria-label reflects Dark
      assert.match(screen.getByRole('button', { name: /Switch theme/i }).getAttribute('aria-label'), /Dark/);
    } finally {
      window.matchMedia = originalMatchMedia;
      window.localStorage.removeItem('bdv-theme');
      document.documentElement.removeAttribute('data-theme');
    }
  });

  it('renders live infrastructure telemetry, loading skeletons, error/retry states, and Refresh All on SettingsPage', async () => {
    let healthCalls = 0;
    let shouldFail = true;
    let releaseDeferred;
    const deferredHealth = new Promise((r) => {
      releaseDeferred = r;
    });

    const fullHealthPayload = {
      status: 'ok',
      service: 'btm-backend',
      environment: 'development',
      storageProvider: 'sqlite',
      persistenceAdapter: 'sqlite+filesystem',
      awsStatus: 'aws-not-configured',
      timestamp: '2026-12-20T12:00:00.000Z',
      subsystems: {
        sqsLogQueue: 'sqlite-local-queue',
        dynamoHeartbeats: 'sqlite',
        s3EvidenceBucket: 'local-filesystem',
        ollama: { configured: true, model: 'qwen2.5-coder:3b', status: 'unavailable' }
      },
      configuration: {
        serviceName: 'btm-backend',
        environment: 'development',
        port: 4000,
        storageProvider: 'sqlite',
        persistenceAdapter: 'sqlite+filesystem',
        databaseStatus: 'connected',
        authentication: { userAuthRequired: false, mode: 'disabled-local' }
      },
      services: {
        aws: { id: 'aws', name: 'AWS Infrastructure', configured: false, connectionStatus: 'not_configured', healthStatus: 'not_configured', checkedAt: '2026-12-20T12:00:00.000Z', responseTimeMs: null, error: null },
        sqsLogQueue: { id: 'sqsLogQueue', name: 'SQS Log Queue (SQLite Local Queue)', configured: true, connectionStatus: 'connected', healthStatus: 'healthy', checkedAt: '2026-12-20T12:00:00.000Z', responseTimeMs: 2, error: null },
        dynamoHeartbeats: { id: 'dynamoHeartbeats', name: 'Agent Heartbeats (SQLite)', configured: true, connectionStatus: 'connected', healthStatus: 'healthy', checkedAt: '2026-12-20T12:00:00.000Z', responseTimeMs: 1, error: null },
        s3EvidenceBucket: { id: 's3EvidenceBucket', name: 'Evidence Store (Local Filesystem)', configured: true, connectionStatus: 'connected', healthStatus: 'healthy', checkedAt: '2026-12-20T12:00:00.000Z', responseTimeMs: 3, error: null },
        database: { id: 'database', name: 'SQLite Database', configured: true, connectionStatus: 'connected', healthStatus: 'healthy', checkedAt: '2026-12-20T12:00:00.000Z', responseTimeMs: 4, error: null },
        ollama: { id: 'ollama', name: 'Local Ollama', configured: true, connectionStatus: 'disconnected', healthStatus: 'unavailable', checkedAt: '2026-12-20T12:00:00.000Z', responseTimeMs: 15, error: 'Connection refused at localhost:11434' },
        redis: { id: 'redis', name: 'Redis', configured: false, connectionStatus: 'not_configured', healthStatus: 'not_configured', checkedAt: '2026-12-20T12:00:00.000Z', responseTimeMs: null, error: null }
      },
      system: {
        appVersion: '0.1.0',
        backendVersion: '0.1.0',
        nodeVersion: 'v24.14.0',
        platform: 'win32 (x64)',
        uptimeSeconds: 3665,
        memory: { rssBytes: 104857600, heapUsedBytes: 52428800, heapTotalBytes: 67108864 },
        cpu: { cores: 8, model: 'Test CPU', processCpuUsage: { user: 120000, system: 45000 } }
      },
      logging: {
        defaultLogLevel: 'info',
        retentionDays: 30,
        maxEventBytes: 32768,
        maxMessageBytes: 16384,
        collectorMaxBufferSize: 500,
        collectorFlushIntervalMs: 5000,
        storageStats: { totalLogs: 42, databaseSizeBytes: 262144 }
      },
      ai: {
        primaryProvider: 'ollama',
        fallbackProvider: 'deepseek',
        activeModel: 'qwen2.5-coder:3b',
        workerEnabledLocally: true,
        ollama: {
          enabled: true,
          baseUrl: 'http://localhost:11434',
          model: 'qwen2.5-coder:3b',
          status: 'unavailable',
          modelAvailable: false,
          installedModels: []
        },
        investigationStats: { completed: 3, queued: 1, running: 0, failed: 0 }
      }
    };

    const fetchMock = createFetchMock({
      'GET /v1/projects': { body: { projects: [], count: 0 } },
      'GET /v1/health': async (url) => {
        healthCalls += 1;
        if (healthCalls === 1) {
          await deferredHealth;
        }
        if (shouldFail) {
          return { status: 503, body: { error: { message: 'Service temporarily unavailable' } } };
        }
        const deep = new URL(url).searchParams.get('deep');
        return {
          body: {
            ...fullHealthPayload,
            probeMode: deep === 'true' ? 'deep' : 'standard'
          }
        };
      }
    });

    renderApp(['/settings'], fetchMock);

    // Loading skeleton shown before initial health resolves
    await waitFor(() => {
      assert.ok(screen.getByLabelText('Loading infrastructure status'));
    });

    // Resolve first health check as failure -> error banner + Retry button shown
    releaseDeferred();
    await waitFor(() => {
      assert.ok(screen.getByText('Backend Health Check Failed'));
      assert.ok(screen.getByRole('button', { name: 'Retry' }));
    });

    // Retry succeeds -> renders real backend metrics and honest unavailable/not configured badges
    shouldFail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      assert.ok(screen.getByText('SQLite Database'));
      assert.ok(screen.getByText('Connection refused at localhost:11434'));
      assert.ok(screen.getByText('v24.14.0 · win32 (x64)'));
      assert.ok(screen.getByText('1h 1m 5s'));
      assert.ok(screen.getByText('42 logs (256.0 KB DB)'));
      assert.ok(screen.getByText('3 completed · 1 queued · 0 failed'));
      assert.ok(screen.getByText('ollama (fallback: deepseek)'));
    });

    // Refresh All triggers deep probe
    const callsBeforeRefresh = healthCalls;
    fireEvent.click(screen.getByRole('button', { name: /Refresh All/i }));
    await waitFor(() => {
      assert.ok(healthCalls > callsBeforeRefresh);
    });
  });
});
