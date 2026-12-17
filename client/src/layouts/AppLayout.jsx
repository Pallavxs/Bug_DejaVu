import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { ROUTES } from '../constants/routes.js';
import { loadProjects, selectProject } from '../features/projects/projectsSlice.js';
import { loadSystemHealth } from '../features/health/healthSlice.js';
import { setLogFilters } from '../features/logs/logsSlice.js';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { formatRelativeTime } from '../utils/formatters.js';

const NAV_ITEMS = [
  { to: ROUTES.OVERVIEW, label: 'Overview', short: 'OV' },
  { to: ROUTES.PROJECTS, label: 'Projects', short: 'PR' },
  { to: ROUTES.SOURCES, label: 'Sources', short: 'SR' },
  { to: ROUTES.LOGS, label: 'Live Logs', short: 'LG' },
  { to: ROUTES.INCIDENTS, label: 'Incidents', short: 'IN' },
  { to: ROUTES.INVESTIGATIONS, label: 'AI Investigations', short: 'AI' },
  { to: ROUTES.AGENTS, label: 'Agent Monitor', short: 'AG' },
  { to: ROUTES.SETTINGS, label: 'Settings', short: 'ST' }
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
  return 'Bug Time Machine';
}

export function AppLayout({ onManualRefresh }) {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [searchInput, setSearchInput] = useState('');

  const { items: projects, selectedProjectId } = useSelector((state) => state.projects);
  const health = useSelector((state) => state.health);

  const selectedProject = projects.find((p) => p.projectId === selectedProjectId) || null;
  const pageTitle = getPageTitle(location.pathname);

  useEffect(() => {
    if (projects.length === 0) {
      dispatch(loadProjects());
    }
    if (health.status === 'idle') {
      dispatch(loadSystemHealth());
    }
  }, [dispatch, projects.length, health.status]);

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
    <div className="min-h-screen bg-[#F8F8F7] text-zinc-900 flex">
      <aside
        aria-label="Primary navigation"
        className={`shrink-0 border-r border-zinc-200 bg-white flex flex-col transition-all duration-150 ${
          collapsed ? 'w-16' : 'w-60'
        }`}
      >
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3.5">
          {!collapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-indigo-600 text-xs font-bold text-white">
                BT
              </div>
              <div className="truncate">
                <div className="text-sm font-semibold text-zinc-900 truncate">Bug Time Machine</div>
                <div className="text-[11px] text-zinc-500">Observability</div>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="rounded border border-zinc-200 px-1.5 py-0.5 text-xs text-zinc-500 hover:bg-zinc-100 cursor-pointer"
          >
            {collapsed ? '»' : '«'}
          </button>
        </div>

        {!collapsed && (
          <div className="border-b border-zinc-200 px-4 py-3 space-y-2">
            <label htmlFor="sidebar-project-select" className="block text-[11px] font-medium text-zinc-500 uppercase tracking-wide">
              Workspace Project
            </label>
            <select
              id="sidebar-project-select"
              value={selectedProjectId || ''}
              onChange={(e) => dispatch(selectProject(e.target.value))}
              className="w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-800 focus:border-indigo-500 focus:outline-none"
            >
              {projects.length === 0 && <option value="">No projects</option>}
              {projects.map((p) => (
                <option key={p.projectId} value={p.projectId}>
                  {p.name}
                </option>
              ))}
            </select>
            <div className="flex items-center justify-between text-[11px] text-zinc-500">
              <span>Environment</span>
              <span className="font-mono text-zinc-700">
                {selectedProject?.environment || health.data?.environment || 'development'}
              </span>
            </div>
          </div>
        )}

        <nav className="flex-1 space-y-0.5 p-2.5">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === ROUTES.OVERVIEW}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
                }`
              }
            >
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[10px] font-mono font-semibold bg-zinc-100 text-zinc-600">
                {item.short}
              </span>
              {!collapsed && <span className="truncate">{item.label}</span>}
            </NavLink>
          ))}
        </nav>

        {!collapsed && (
          <div className="border-t border-zinc-200 px-4 py-3 text-xs text-zinc-500">
            <div className="font-medium text-zinc-700">Local Operator</div>
            <div className="text-[11px]">Auth not configured</div>
          </div>
        )}
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-white px-6 py-3">
          <div className="flex items-center gap-3">
            <h1 className="text-base font-semibold text-zinc-900">{pageTitle}</h1>
            <StatusBadge
              value={health.data?.status || (health.status === 'failed' ? 'unavailable' : 'loading')}
              label={health.data?.status === 'ok' ? 'API Connected' : health.status === 'failed' ? 'API Offline' : 'Checking'}
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <form onSubmit={handleSearchSubmit} className="flex items-center">
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search logs..."
                aria-label="Search logs"
                className="w-44 md:w-56 rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs text-zinc-800 placeholder:text-zinc-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </form>

            <span className="text-xs text-zinc-500">
              Updated {formatRelativeTime(health.lastCheckedAt)}
            </span>

            <button
              type="button"
              onClick={handleRefreshClick}
              className="rounded-md border border-zinc-200 bg-white px-3 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
            >
              Refresh
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
