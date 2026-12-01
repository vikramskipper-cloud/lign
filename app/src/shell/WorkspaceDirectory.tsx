import { lazy, Suspense, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Plus, Search } from 'lucide-react'
import { useNavigationContext } from './navigationContext'
import { useOverviewHub, orderAttention } from '@/features/oversight/hub'
import {
  useManageableWorkspaces,
  useProjectUpdates,
} from '@/features/oversight/homeQueries'
import { waitingAge } from '@/features/oversight/homeModel'
import {
  projectStatuses,
  matchesProjectStatus,
  projectInitials,
  useProjectTeams,
  type ProjectStatusFilter,
} from '@/features/projects/portfolio'
import { relative, absolute } from '@/lib/formatDate'
import '@/features/organization/navigation.css'
const OrganizationNewProject = lazy(
  () => import('@/features/projects/OrganizationNewProject'),
)
export function Component() {
  const context = useNavigationContext(),
    [params, setParams] = useSearchParams(),
    navigate = useNavigate(),
    [creating, setCreating] = useState(false),
    hub = useOverviewHub(context.organizationId, undefined, true),
    updates = useProjectUpdates(context.organizationId),
    manageable = useManageableWorkspaces(
      context.organizationId,
      context.workspaces,
    ),
    tabs = useRef<(HTMLButtonElement | null)[]>([])
  const scope = params.get('workspace') ?? params.get('ws') ?? '',
    search = params.get('q') ?? '',
    raw = params.get('status') ?? 'active',
    status: ProjectStatusFilter = projectStatuses.some((s) => s.id === raw)
      ? (raw as ProjectStatusFilter)
      : 'active'
  const setFilter = (key: string, value: string) =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old)
        next.delete('ws')
        if (key !== 'workspace' && scope) next.set('workspace', scope)
        value ? next.set(key, value) : next.delete(key)
        return next
      },
      { replace: true },
    )
  const all = hub.data?.projects ?? [],
    team = useProjectTeams(all.map((p) => p.id)),
    workspaces = hub.data?.workspaces ?? [],
    times = new Map(updates.data?.map((p) => [p.id, p.updated_at]) ?? [])
  const scoped = all.filter((p) => !scope || p.workspaceId === scope),
    counts = Object.fromEntries(
      projectStatuses.map((s) => [
        s.id,
        scoped.filter((p) => matchesProjectStatus(p, s.id)).length,
      ]),
    )
  const projects = scoped
    .filter(
      (p) =>
        matchesProjectStatus(p, status) &&
        `${p.name} ${p.code ?? ''}`
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    )
    .sort(
      (a, b) =>
        (times.get(b.id) ?? '').localeCompare(times.get(a.id) ?? '') ||
        a.id.localeCompare(b.id),
    )
  if (context.isLoading || hub.isLoading)
    return (
      <p role="status" className="management-page">
        Loading projects…
      </p>
    )
  if (context.isError || hub.isError || !hub.data)
    return (
      <div className="management-page">
        <h1>Projects</h1>
        <p role="alert">Could not load projects.</p>
        <button
          className="management-button"
          onClick={() => {
            void context.refresh()
            void hub.refetch()
          }}
        >
          Retry
        </button>
      </div>
    )
  const active = all.filter((p) => matchesProjectStatus(p, 'active')).length
  return (
    <div className="management-page">
      <header className="management-heading">
        <div>
          <h1>Projects</h1>
          <p>
            {active} active {active === 1 ? 'project' : 'projects'} across{' '}
            {workspaces.length}{' '}
            {workspaces.length === 1 ? 'workspace' : 'workspaces'}
          </p>
        </div>
        {(context.isAdmin || Boolean(manageable.data?.length)) && (
          <button
            className="management-button management-primary"
            disabled={manageable.isLoading || manageable.isError}
            onClick={() => setCreating(true)}
          >
            <Plus size={17} aria-hidden="true" />
            New project
          </button>
        )}
      </header>
      <div className="project-toolbar">
        <div
          role="tablist"
          aria-label="Project status"
          className="project-status-track"
        >
          {projectStatuses.map((s, i) => (
            <button
              key={s.id}
              ref={(el) => {
                tabs.current[i] = el
              }}
              role="tab"
              id={'project-status-' + s.id}
              aria-selected={status === s.id}
              aria-controls="project-results"
              tabIndex={status === s.id ? 0 : -1}
              onClick={() => setFilter('status', s.id)}
              onKeyDown={(e) => {
                const index =
                  e.key === 'ArrowRight'
                    ? (i + 1) % 4
                    : e.key === 'ArrowLeft'
                      ? (i + 3) % 4
                      : e.key === 'Home'
                        ? 0
                        : e.key === 'End'
                          ? 3
                          : -1
                if (index < 0) return
                e.preventDefault()
                setFilter('status', projectStatuses[index].id)
                tabs.current[index]?.focus()
              }}
            >
              {s.label}
              <span>{counts[s.id]}</span>
            </button>
          ))}
        </div>
        <div className="project-search-controls">
          <label className="project-search">
            <span className="sr-only">Search name or code</span>
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              placeholder="Search name or code"
              value={search}
              onChange={(e) => setFilter('q', e.target.value)}
            />
          </label>
          {workspaces.length > 1 && (
            <label>
              <span className="sr-only">Workspace</span>
              <select
                aria-label="Workspace"
                value={scope}
                onChange={(e) => setFilter('workspace', e.target.value)}
              >
                <option value="">All workspaces</option>
                {workspaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
                {scope && !workspaces.some((w) => w.id === scope) && (
                  <option value={scope}>Unavailable workspace</option>
                )}
              </select>
            </label>
          )}
        </div>
      </div>
      {(updates.isError || team.isError || manageable.isError) && (
        <p role="alert">
          {updates.isError
            ? 'Update times are unavailable.'
            : team.isError
              ? 'Team details are unavailable.'
              : 'Could not check project creation access.'}{' '}
          <button
            className="management-text-button"
            onClick={() => {
              void updates.refetch()
              void team.refetch()
              void manageable.refetch()
            }}
          >
            Retry
          </button>
        </p>
      )}
      <section
        id="project-results"
        role="tabpanel"
        aria-labelledby={'project-status-' + status}
        tabIndex={0}
        className="management-card"
      >
        <div
          className="management-table-scroll"
          role="region"
          aria-label="Projects table"
          tabIndex={0}
        >
          <table className="management-table project-index-table">
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col">Phase</th>
                <th scope="col">Next step</th>
                <th scope="col">Team</th>
                <th scope="col" className="align-right">
                  Updated
                </th>
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => {
                const to = `/workspace/${p.workspaceId}/project/${p.id}/overview`,
                  next = orderAttention(p.summary.actions)[0],
                  members = team.data?.[p.id] ?? [],
                  old =
                    next &&
                    Date.now() - new Date(next.since).getTime() > 7 * 86400000
                return (
                  <tr
                    key={p.id}
                    className="project-index-row"
                    onClick={(e) => {
                      if (
                        !(e.target as HTMLElement).closest(
                          'a,button,input,select',
                        ) &&
                        !(e.ctrlKey || e.metaKey || e.shiftKey) &&
                        !window.getSelection()?.toString()
                      )
                        navigate(to)
                    }}
                  >
                    <td>
                      <Link className="project-cell-link" to={to}>
                        <span className="project-cell-name">{p.name}</span>
                        <span className="project-cell-meta">
                          {p.code && (
                            <>
                              <code>{p.code}</code> ·{' '}
                            </>
                          )}
                          {p.workspaceName}
                        </span>
                      </Link>
                    </td>
                    <td>
                      <span className="management-phase">
                        {p.summary.phase}
                      </span>
                    </td>
                    <td>
                      {next ? (
                        <>
                          <span>{next.title}</span>
                          <span
                            className={
                              old ? 'management-aged' : 'management-muted'
                            }
                          >
                            {' '}
                            ·{' '}
                            {waitingAge(next.since, Date.now()).replace(
                              /^Waiting /,
                              'waiting ',
                            )}
                          </span>
                        </>
                      ) : (
                        <span className="management-muted">
                          No pending next step
                        </span>
                      )}
                    </td>
                    <td>
                      <div
                        className="project-avatars"
                        aria-label={
                          members.length
                            ? 'Project team: ' +
                              members.map((m) => m.name).join(', ')
                            : team.isLoading
                              ? 'Loading team'
                              : 'No assigned team'
                        }
                      >
                        {members.slice(0, 3).map((m) => (
                          <span
                            className="project-avatar"
                            key={m.id}
                            title={m.name}
                          >
                            {projectInitials(m.name)}
                          </span>
                        ))}
                        {members.length > 3 && (
                          <span
                            className="project-avatar-more"
                            title={members
                              .slice(3)
                              .map((m) => m.name)
                              .join(', ')}
                          >
                            +{members.length - 3}
                          </span>
                        )}
                        {!members.length && (
                          <span className="management-muted">
                            {team.isLoading
                              ? 'Loading…'
                              : team.isError
                                ? 'Unavailable'
                                : '—'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="align-right management-updated">
                      <time
                        dateTime={times.get(p.id)}
                        title={absolute(times.get(p.id))}
                      >
                        {times.has(p.id) ? relative(times.get(p.id)) : '—'}
                      </time>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {!projects.length && (
          <p className="management-empty">
            {search.trim()
              ? 'No projects match your search.'
              : scope && status === 'all' && all.length > 0
                ? 'No projects in this workspace.'
                : projectStatuses.find((s) => s.id === status)!.empty}
          </p>
        )}
      </section>
      {creating && context.organizationId && (
        <Suspense fallback={<p role="status">Loading project form…</p>}>
          <OrganizationNewProject
            orgId={context.organizationId}
            workspaces={context.workspaces.filter((w) =>
              manageable.data?.includes(w.id),
            )}
            open={creating}
            onOpenChange={setCreating}
          />
        </Suspense>
      )}
    </div>
  )
}
