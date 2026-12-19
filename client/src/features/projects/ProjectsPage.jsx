import { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Card } from '../../components/Card.jsx';
import { StateBanner } from '../../components/StateBanner.jsx';
import { CopyButton } from '../../components/CopyButton.jsx';
import { addProject, loadProjects, resetCreateState, selectProject } from './projectsSlice.js';
import { formatTimestamp } from '../../utils/formatters.js';

export function ProjectsPage() {
  const dispatch = useDispatch();
  const { items, selectedProjectId, status, error, createStatus, createError } = useSelector(
    (state) => state.projects
  );

  const [showDialog, setShowDialog] = useState(false);
  const [name, setName] = useState('');
  const [projectId, setProjectId] = useState('');
  const [environment, setEnvironment] = useState('development');
  const [description, setDescription] = useState('');

  useEffect(() => {
    if (status === 'idle') {
      dispatch(loadProjects());
    }
  }, [dispatch, status]);

  async function handleCreate(e) {
    e.preventDefault();
    if (!name.trim()) return;
    const action = await dispatch(
      addProject({
        name: name.trim(),
        ...(projectId.trim() ? { projectId: projectId.trim() } : {}),
        environment,
        description: description.trim()
      })
    );
    if (addProject.fulfilled.match(action)) {
      setName('');
      setProjectId('');
      setDescription('');
      setShowDialog(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-zinc-900 tracking-tight">Projects</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            Manage registered Bug_DejaVu projects via <code className="font-mono text-purple-700">/v1/projects</code>
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            dispatch(resetCreateState());
            setShowDialog(true);
          }}
          className="rounded-lg bg-purple-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-purple-600 cursor-pointer transition-colors"
        >
          New Project
        </button>
      </div>

      {error && <StateBanner type="error" title="Error loading projects" message={error} />}

      {showDialog && (
        <Card title="Create Project" subtitle="Register a project to collect logs and incidents">
          <form onSubmit={handleCreate} className="space-y-4">
            {createError && <StateBanner type="error" title="Validation error" message={createError} />}
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="proj-name" className="block text-xs font-medium text-zinc-700 mb-1">
                  Project Name *
                </label>
                <input
                  id="proj-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Payments API"
                  className="w-full rounded-lg border border-zinc-200 px-3 py-1.5 text-xs focus:border-purple-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="proj-id" className="block text-xs font-medium text-zinc-700 mb-1">
                  Project ID (optional)
                </label>
                <input
                  id="proj-id"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  placeholder="Auto-generated UUID if blank"
                  className="w-full rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-mono focus:border-purple-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="proj-env" className="block text-xs font-medium text-zinc-700 mb-1">
                  Environment
                </label>
                <select
                  id="proj-env"
                  value={environment}
                  onChange={(e) => setEnvironment(e.target.value)}
                  className="w-full rounded-lg border border-zinc-200 px-3 py-1.5 text-xs bg-white focus:border-purple-600 focus:outline-none"
                >
                  <option value="development">development</option>
                  <option value="staging">staging</option>
                  <option value="production">production</option>
                </select>
              </div>
              <div>
                <label htmlFor="proj-desc" className="block text-xs font-medium text-zinc-700 mb-1">
                  Description
                </label>
                <input
                  id="proj-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional service notes"
                  className="w-full rounded-lg border border-zinc-200 px-3 py-1.5 text-xs focus:border-purple-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDialog(false)}
                className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={createStatus === 'loading'}
                className="rounded-lg bg-purple-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-purple-600 disabled:opacity-50 cursor-pointer"
              >
                {createStatus === 'loading' ? 'Creating...' : 'Create Project'}
              </button>
            </div>
          </form>
        </Card>
      )}

      {status === 'loading' && items.length === 0 ? (
        <Card><p className="text-xs text-zinc-500">Loading projects...</p></Card>
      ) : items.length === 0 ? (
        <StateBanner
          type="empty"
          title="No projects yet"
          message="Create your first project to start ingesting logs and monitoring incidents."
        />
      ) : (
        <Card noPadding title="Registered Projects" subtitle={`${items.length} project(s)`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 bg-[#FAF9F6]/80 text-[11px] font-medium text-zinc-500 uppercase tracking-wider">
                  <th className="py-2.5 pl-5 pr-3">Name</th>
                  <th className="py-2.5 px-3">Project ID</th>
                  <th className="py-2.5 px-3">Environment</th>
                  <th className="py-2.5 px-3">Created</th>
                  <th className="py-2.5 pl-3 pr-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {items.map((proj) => {
                  const isSelected = proj.projectId === selectedProjectId;
                  return (
                    <tr
                      key={proj.projectId}
                      className={`transition-colors ${
                        isSelected ? 'bg-purple-50/40' : 'hover:bg-zinc-50/90'
                      }`}
                    >
                      <td className="py-3 pl-5 pr-3">
                        <div className="font-medium text-zinc-900">{proj.name}</div>
                        {proj.description && (
                          <div className="text-[11px] text-zinc-500 mt-0.5">{proj.description}</div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div className="inline-flex items-center gap-1.5">
                          <span className="font-mono text-[11px] text-zinc-600">{proj.projectId}</span>
                          <CopyButton text={proj.projectId} label="Copy" />
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <span className="rounded bg-zinc-100 px-2 py-0.5 font-mono text-[11px] text-zinc-700 border border-zinc-200/70">
                          {proj.environment}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-zinc-500 tabular-nums whitespace-nowrap">
                        {formatTimestamp(proj.createdAt)}
                      </td>
                      <td className="py-3 pl-3 pr-5 text-right">
                        <button
                          type="button"
                          onClick={() => dispatch(selectProject(proj.projectId))}
                          className={`rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-purple-50 text-purple-800 border border-purple-200'
                              : 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                          }`}
                        >
                          {isSelected ? 'Selected' : 'Select'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
