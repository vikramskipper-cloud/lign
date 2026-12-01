import { lazy, Suspense, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Plus } from 'lucide-react'
import { useNavigationContext } from './navigationContext'
import { useOverviewHub, orderAttention } from '@/features/oversight/hub'
import {
  useManageableWorkspaces,
  useProjectUpdates,
} from '@/features/oversight/homeQueries'
import { relative } from '@/lib/formatDate'
import '@/features/oversight/home.css'
const NewWorkspaceDialog = lazy(() =>
  import('@/features/workspaces/NewWorkspaceDialog').then((m) => ({
    default: m.NewWorkspaceDialog,
  })),
)
const OrganizationNewProject = lazy(
  () => import('@/features/projects/OrganizationNewProject'),
)
export function Component() {
  const context = useNavigationContext(),
    [params, setParams] = useSearchParams(),
    [search, setSearch] = useState(''),
    [phase, setPhase] = useState('all'),
    [creating, setCreating] = useState(false),
    [projectOpen, setProjectOpen] = useState(false),
    hub = useOverviewHub(context.organizationId, undefined, true),
    updates = useProjectUpdates(context.organizationId),
    manageable = useManageableWorkspaces(
      context.organizationId,
      context.workspaces,
    )
  const workspaces = context.workspaces.filter(
      (w) =>
        w.organization_id === context.organizationId && w.status === 'active',
    ),
    scope = params.get('ws') ?? 'all',
    times = new Map(updates.data?.map((p) => [p.id, p.updated_at]) ?? [])
  const projects = (hub.data?.projects ?? [])
    .filter(
      (p) =>
        (scope === 'all' || p.workspaceId === scope) &&
        (phase === 'all' || p.summary.phase === phase) &&
        `${p.name} ${p.code ?? ''} ${p.workspaceName} ${p.summary.lead}`
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    )
    .sort((a, b) =>
      (times.get(b.id) ?? '').localeCompare(times.get(a.id) ?? ''),
    )
  if (context.isLoading || hub.isLoading)
    return (
      <p role="status" className="p-6">
        Loading projects…
      </p>
    )
  if (context.isError || hub.isError)
    return (
      <div className="p-6">
        <p role="alert">Could not load projects.</p>
        <button
          className="auth-link"
          onClick={() => {
            void context.refresh()
            void hub.refetch()
          }}
        >
          Retry
        </button>
      </div>
    )
  return (
    <div className="org-home">
      <header className="home-heading">
        <div>
          <h1>Projects</h1>
          <p className="home-summary">
            {context.organizationName} · {projects.length}{' '}
            {projects.length === 1 ? 'project' : 'projects'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {context.isAdmin && (
            <button className="home-button" onClick={() => setCreating(true)}>
              New workspace
            </button>
          )}
          {(context.isAdmin || Boolean(manageable.data?.length)) && (
            <button
              className="home-button home-primary"
              disabled={manageable.isLoading || manageable.isError}
              onClick={() => setProjectOpen(true)}
            >
              <Plus size={16} aria-hidden="true" />
              New project
            </button>
          )}
        </div>
      </header>
      <div className="flex flex-wrap gap-4">
        <label className="min-w-40 flex-1 text-sm">
          Find a project
          <input
            className="auth-field mt-2 w-full"
            type="search"
            placeholder="Project, code or lead"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label className="text-sm">
          Workspace
          <select
            className="auth-field mt-2 block min-h-10"
            aria-label="Workspace filter"
            value={scope}
            onChange={(e) =>
              setParams((old) => {
                const next = new URLSearchParams(old)
                e.target.value === 'all'
                  ? next.delete('ws')
                  : next.set('ws', e.target.value)
                return next
              })
            }
          >
            <option value="all">All workspaces</option>
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
            {scope !== 'all' && !workspaces.some((w) => w.id === scope) && (
              <option value={scope}>Unavailable workspace</option>
            )}
          </select>
        </label>
        <label className="text-sm">
          Phase
          <select
            className="auth-field mt-2 block min-h-10"
            aria-label="Phase filter"
            value={phase}
            onChange={(e) => setPhase(e.target.value)}
          >
            <option value="all">All phases</option>
            {[
              'Requirements & references',
              'Design proposal',
              'Detailed design',
            ].map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
      </div>
      {updates.isError && (
        <p role="alert">
          Could not load update times.{' '}
          <button className="auth-link" onClick={() => void updates.refetch()}>
            Retry
          </button>
        </p>
      )}
      {manageable.isError && (
        <p role="alert">
          Could not check creation access.{' '}
          <button
            className="auth-link"
            onClick={() => void manageable.refetch()}
          >
            Retry
          </button>
        </p>
      )}
      <div className="home-card">
        <div
          className="home-table-scroll"
          role="region"
          aria-label="Projects"
          tabIndex={0}
        >
          <table className="home-project-table">
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col">Workspace</th>
                <th scope="col">Phase</th>
                <th scope="col">Next step</th>
                <th scope="col">Lead</th>
                <th scope="col" className="home-updated">
                  Updated
                </th>
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => {
                const next = orderAttention(p.summary.actions)[0]
                return (
                  <tr key={p.id}>
                    <td>
                      <Link
                        to={`/workspace/${p.workspaceId}/project/${p.id}/overview`}
                      >
                        {p.name}
                      </Link>
                    </td>
                    <td>{p.workspaceName}</td>
                    <td>
                      <span className="home-phase">{p.summary.phase}</span>
                    </td>
                    <td>
                      {next ? (
                        <Link to={next.to}>{next.title}</Link>
                      ) : (
                        'No pending decisions'
                      )}
                    </td>
                    <td>{p.summary.lead}</td>
                    <td className="home-updated">
                      {times.has(p.id) ? relative(times.get(p.id)) : '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {!projects.length && (
          <p className="home-empty">
            {search || scope !== 'all' || phase !== 'all'
              ? 'No projects match these filters.'
              : 'No projects yet. Create a workspace or your first project to get started.'}
          </p>
        )}
      </div>
      {creating && (
        <Suspense fallback={<p role="status">Loading workspace form…</p>}>
          <NewWorkspaceDialog
            organizationId={context.organizationId}
            open={creating}
            onOpenChange={setCreating}
          />
        </Suspense>
      )}
      {projectOpen && context.organizationId && (
        <Suspense fallback={<p role="status">Loading project form…</p>}>
          <OrganizationNewProject
            orgId={context.organizationId}
            workspaces={workspaces.filter((w) =>
              manageable.data?.includes(w.id),
            )}
            open={projectOpen}
            onOpenChange={setProjectOpen}
          />
        </Suspense>
      )}
    </div>
  )
}
