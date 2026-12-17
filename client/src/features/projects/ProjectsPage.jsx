import { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Card } from '../../components/Card.jsx';
import { StateBanner } from '../../components/StateBanner.jsx';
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
          <h2 className="text-lg font-semibold text-zinc-900">Projects</h2>
          <p className="text-xs text-zinc-500">
            Manage registered Bug Time Machine projects via <code className="text-indigo-600">/v1/projects</code>
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            dispatch(resetCreateState());
            setShowDialog(true);
          }}
          className="rounded-md bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500 cursor-pointer"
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
                  className="w-full rounded-md border border-zinc-200 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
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
                  className="w-full rounded-md border border-zinc-200 px-3 py-1.5 text-sm font-mono focus:border-indigo-500 focus:outline-none"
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
                  className="w-full rounded-md border border-zinc-200 px-3 py-1.5 text-sm bg-white focus:border-indigo-500 focus:outline-none"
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
                  className="w-full rounded-md border border-zinc-200 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDialog(false)}
                className="rounded-md border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={createStatus === 'loading'}
                className="rounded-md bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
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
        <Card title="Registered Projects" subtitle={`${items.length} project(s)`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-200 text-zinc-500">
                  <th className="pb-2 font-medium">Name</th>
                  <th className="pb-2 font-medium">Project ID</th>
                  <th className="pb-2 font-medium">Environment</th>
                  <th className="pb-2 font-medium">Created</th>
                  <th className="pb-2 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {items.map((proj) => {
                  const isSelected = proj.projectId === selectedProjectId;
                  return (
                    <tr key={proj.projectId} className="hover:bg-zinc-50">
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-zinc-900">{proj.name}</div>
                        {proj.description && (
                          <div className="text-[11px] text-zinc-500">{proj.description}</div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-zinc-600">{proj.projectId}</td>
                      <td className="py-2.5 pr-3 font-mono text-zinc-700">{proj.environment}</td>
                      <td className="py-2.5 pr-3 text-zinc-500">{formatTimestamp(proj.createdAt)}</td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => dispatch(selectProject(proj.projectId))}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                            isSelected
                              ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                              : 'border border-zinc-200 text-zinc-700 hover:bg-zinc-100'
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
