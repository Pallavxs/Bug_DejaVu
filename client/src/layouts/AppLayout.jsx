import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { ROUTES } from '../constants/routes.js';
import { loadProjects, selectProject } from '../features/projects/projectsSlice.js';
import { loadSystemHealth } from '../features/health/healthSlice.js';
import { setLogFilters } from '../features/logs/logsSlice.js';
import { logoutUser } from '../features/auth/authSlice.js';
import { BrandLogo } from '../components/BrandLogo.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { ThemeToggle } from '../components/ThemeToggle.jsx';
import { formatRelativeTime } from '../utils/formatters.js';

function NavIcon({ name, className = 'h-4 w-4' }) {
  const props = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: '1.75',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    className,
    'aria-hidden': 'true'
  };

  switch (name) {
    case 'overview':
      return (
        <svg {...props}>
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </svg>
      );
    case 'projects':
      return (
        <svg {...props}>
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
        </svg>
      );
    case 'sources':
      return (
        <svg {...props}>
          <ellipse cx="12" cy="5" rx="8" ry="3" />
          <path d="M4 5v6c0 1.66 3.58 3 8 3s8-1.34 8-3V5" />
          <path d="M4 11v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6" />
        </svg>
      );
    case 'logs':
      return (
        <svg {...props}>
          <path d="M4 6h16M4 12h16M4 18h10" />
        </svg>
      );
    case 'incidents':
      return (
        <svg {...props}>
          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
          <line x1="12" y1="9" x2="12" y2="13" />
          <line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
      );
    case 'investigations':
      return (
        <svg {...props}>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
          <path d="M11 8v6M8 11h6" />
        </svg>
      );
    case 'agents':
      return (
        <svg {...props}>
          <path d="M2 12h4l3-7 4 14 3-7h6" />
        </svg>
      );
    case 'settings':
    default:
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.79 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
  }
}

const NAV_ITEMS = [
  { to: ROUTES.OVERVIEW, label: 'Overview', icon: 'overview' },
  { to: ROUTES.PROJECTS, label: 'Projects', icon: 'projects' },
  { to: ROUTES.SOURCES, label: 'Sources', icon: 'sources' },
  { to: ROUTES.LOGS, label: 'Live Logs', icon: 'logs' },
  { to: ROUTES.INCIDENTS, label: 'Incidents', icon: 'incidents' },
  { to: ROUTES.INVESTIGATIONS, label: 'AI Investigations', icon: 'investigations' },
  { to: ROUTES.AGENTS, label: 'Agent Monitor', icon: 'agents' },
  { to: ROUTES.SETTINGS, label: 'Settings', icon: 'settings' }
];

function getPageTitle(pathname) {
  if (pathname === '/') return 'Overview';
  if (pathname.startsWith('/projects')) return 'Projects';
  if (pathname.startsWith('/sources')) return 'Sources';
  if (pathname.startsWith('/logs')) return 'Live Logs';
  if (pathname.startsWith('/incidents/')) return 'Incident Detail';
  if (pathname.startsWith('/incidents')) return 'Incidents';
  if (pathname.startsWith('/investigations')) return 'AI Investigations';
  if (pathname.startsWith('/agents')) return 'Agent Monitor';
  if (pathname.startsWith('/settings')) return 'Settings';
  return 'Bug_DejaVu';
}

export function AppLayout({ onManualRefresh }) {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');

  const { items: projects, selectedProjectId } = useSelector((state) => state.projects);
  const { authenticated, configured, user } = useSelector((state) => state.auth);
  const health = useSelector((state) => state.health);

  const selectedProject = projects.find((p) => p.projectId === selectedProjectId) || null;
  const pageTitle = getPageTitle(location.pathname);
  const isLogsRoute = location.pathname.startsWith(ROUTES.LOGS);

  useEffect(() => {
    if (projects.length === 0) {
      dispatch(loadProjects());
    }
    if (health.status === 'idle') {
      dispatch(loadSystemHealth());
    }
  }, [dispatch, projects.length, health.status]);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  function handleSearchSubmit(e) {
    e.preventDefault();
    dispatch(setLogFilters({ search: searchInput.trim() }));
    navigate(ROUTES.LOGS);
  }

  function handleRefreshClick() {
    dispatch(loadSystemHealth());
    dispatch(loadProjects());
    onManualRefresh?.();
  }

  return (
    <div className="h-screen overflow-hidden bg-[var(--bdv-bg)] text-[var(--bdv-text)] flex">
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-[var(--bdv-overlay-bg)] md:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Primary navigation"
        className={`fixed inset-y-0 left-0 z-40 md:static h-full shrink-0 border-r border-[var(--bdv-border)] bg-[var(--bdv-sidebar-bg)] flex flex-col transition-all duration-150 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        } ${collapsed ? 'md:w-16 w-64' : 'w-64'}`}
      >
        <div className="h-14 flex items-center justify-between gap-2 border-b border-[var(--bdv-border)] px-3.5">
          <BrandLogo size={collapsed ? 'sm' : 'md'} showText={!collapsed || mobileOpen} />
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden md:inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--bdv-border)] text-xs text-[var(--bdv-text-muted)] hover:bg-[var(--bdv-surface-hover)] hover:text-[var(--bdv-text)] cursor-pointer transition-colors"
          >
            {collapsed ? '»' : '«'}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
            className="md:hidden inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--bdv-border)] text-xs text-[var(--bdv-text-muted)] hover:bg-[var(--bdv-surface-hover)] cursor-pointer shrink-0"
          >
            ×
          </button>
        </div>

        {(!collapsed || mobileOpen) && (
          <div className="border-b border-[var(--bdv-border)] px-3.5 py-3 space-y-2 bg-[var(--bdv-surface-muted)]">
            <label
              htmlFor="sidebar-project-select"
              className="block text-[10px] font-semibold text-[var(--bdv-text-muted)] uppercase tracking-wider"
            >
              Workspace Project
            </label>
            <select
              id="sidebar-project-select"
              value={selectedProjectId || ''}
              onChange={(e) => dispatch(selectProject(e.target.value))}
              className="w-full rounded-lg border border-[var(--bdv-input-border)] bg-[var(--bdv-input-bg)] px-2.5 py-1.5 text-xs font-medium text-[var(--bdv-text)] focus:border-[var(--bdv-accent)] focus:outline-none transition-colors"
            >
              {projects.length === 0 && <option value="">No projects</option>}
              {projects.map((p) => (
                <option key={p.projectId} value={p.projectId}>
                  {p.name}
                </option>
              ))}
            </select>
            <div className="flex items-center justify-between text-[11px] pt-0.5">
              <span className="text-[var(--bdv-text-subtle)]">Environment</span>
              <span className="rounded bg-[var(--bdv-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--bdv-text-secondary)] border border-[var(--bdv-border)]">
                {selectedProject?.environment || health.data?.environment || 'development'}
              </span>
            </div>
          </div>
        )}

        <nav className="flex-1 space-y-1 p-2.5 overflow-y-auto">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === ROUTES.OVERVIEW}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                `group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors ${
                  isActive
                    ? 'bg-[var(--bdv-nav-active-bg)] text-[var(--bdv-nav-active-text)] border border-[var(--bdv-nav-active-border)]'
                    : 'text-[var(--bdv-text-muted)] border border-transparent hover:bg-[var(--bdv-surface-hover)] hover:text-[var(--bdv-text)]'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <NavIcon
                    name={item.icon}
                    className={`h-4 w-4 shrink-0 ${
                      isActive ? 'text-[var(--bdv-accent-text)]' : 'text-[var(--bdv-text-subtle)] group-hover:text-[var(--bdv-text-secondary)]'
                    }`}
                  />
                  {(!collapsed || mobileOpen) && <span className="truncate">{item.label}</span>}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        {(!collapsed || mobileOpen) && (
          <div className="border-t border-[var(--bdv-border)] px-3.5 py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-7 w-7 shrink-0 rounded-full bg-[var(--bdv-accent-soft)] border border-[var(--bdv-accent-border)] text-[var(--bdv-accent-text)] flex items-center justify-center text-[11px] font-semibold">
                {authenticated && user?.name
                  ? user.name
                      .split(/\s+/)
                      .map((p) => p[0])
                      .join('')
                      .slice(0, 2)
                      .toUpperCase()
                  : 'LO'}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-medium text-[var(--bdv-text)] truncate">
                  {authenticated ? user?.name || user?.email : 'Local Operator'}
                </div>
                <div className="text-[11px] text-[var(--bdv-text-subtle)] truncate">
                  {authenticated
                    ? user?.email || 'Cognito session active'
                    : configured
                      ? 'Not signed in'
                      : 'Auth not configured'}
                </div>
              </div>
            </div>
            {authenticated && (
              <button
                type="button"
                onClick={async () => {
                  await dispatch(logoutUser());
                  navigate(ROUTES.LOGIN, { replace: true });
                }}
                className="shrink-0 rounded-md border border-[var(--bdv-border)] px-2 py-1 text-[11px] font-medium text-[var(--bdv-text-muted)] hover:bg-[var(--bdv-surface-hover)] hover:text-[var(--bdv-text)] cursor-pointer transition-colors"
              >
                Sign out
              </button>
            )}
          </div>
        )}
      </aside>

      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        <header className="shrink-0 z-20 min-h-14 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--bdv-border)] bg-[var(--bdv-header-bg)] backdrop-blur-xs px-4 sm:px-6 py-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="md:hidden inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--bdv-border)] text-[var(--bdv-text-muted)] hover:bg-[var(--bdv-surface-hover)] cursor-pointer"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.75">
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <h1 className="text-sm sm:text-base font-semibold tracking-tight text-[var(--bdv-text)] truncate">
              {pageTitle}
            </h1>
            <StatusBadge
              value={health.data?.status || (health.status === 'failed' ? 'unavailable' : 'loading')}
              label={health.data?.status === 'ok' ? 'API Connected' : health.status === 'failed' ? 'API Offline' : 'Checking'}
            />
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <form onSubmit={handleSearchSubmit} className="flex items-center">
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search logs..."
                aria-label="Search logs"
                className="w-32 sm:w-48 md:w-56 rounded-lg border border-[var(--bdv-input-border)] bg-[var(--bdv-input-muted-bg)] px-2.5 py-1 text-xs text-[var(--bdv-text)] placeholder:text-[var(--bdv-placeholder)] focus:border-[var(--bdv-accent)] focus:bg-[var(--bdv-input-bg)] focus:outline-none transition-colors"
              />
            </form>

            <span className="hidden sm:inline text-[11px] text-[var(--bdv-text-subtle)] tabular-nums whitespace-nowrap">
              Updated {formatRelativeTime(health.lastCheckedAt)}
            </span>

            <button
              type="button"
              onClick={handleRefreshClick}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--bdv-border)] bg-[var(--bdv-surface)] px-2.5 py-1 text-xs font-medium text-[var(--bdv-text-secondary)] hover:bg-[var(--bdv-surface-hover)] hover:text-[var(--bdv-text)] cursor-pointer transition-colors"
            >
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 text-[var(--bdv-text-muted)]" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
                <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                <polyline points="21 3 21 9 15 9" />
              </svg>
              <span>Refresh</span>
            </button>

            <ThemeToggle />
          </div>
        </header>

        <main
          className={`flex-1 min-h-0 p-4 sm:p-6 max-w-[1440px] w-full mx-auto ${
            isLogsRoute ? 'flex flex-col overflow-hidden' : 'overflow-y-auto'
          }`}
        >
          <Outlet />
        </main>
      </div>
    </div>
  );
}
