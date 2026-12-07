import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, Search } from 'lucide-react'
import { toast } from 'sonner'
import { useNavigationContext } from './navigationContext'
import { orderAttention } from '@/features/oversight/hub'
import { useManageableWorkspaces } from '@/features/oversight/homeQueries'
import { waitingAge } from '@/features/oversight/homeModel'
import {
  projectStatuses,
  usePortfolioProjectDetails,
  usePortfolioProjects,
  type PortfolioProject,
  type ProjectStatusFilter,
} from '@/features/projects/portfolio'
import {
  rememberProjectsPath,
  withProjectsReturn,
} from '@/features/projects/portfolioReturn'
import { relative, absolute } from '@/lib/formatDate'
import { supabase } from '@/lib/supabase'
import { humanizeError } from '@/features/shared/errors'
import { qk } from '@/lib/queryKeys'
import { useConfirm } from '@/ui/dialog'
import '@/features/organization/navigation.css'

const OrganizationNewProject = lazy(
  () => import('@/features/projects/OrganizationNewProject'),
)
const NewWorkspaceDialog = lazy(() =>
  import('@/features/workspaces/NewWorkspaceDialog').then((m) => ({
    default: m.NewWorkspaceDialog,
  })),
)

export function Component() {
  const context = useNavigationContext()
  const orgId = context.organizationId
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const confirm = useConfirm()
  const [creating, setCreating] = useState<'project' | 'workspace' | null>(null)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const scope = params.get('workspace') ?? params.get('ws') ?? ''
  const search = params.get('q') ?? ''
  const [settledSearch, setSettledSearch] = useState(search.trim())
  useEffect(() => {
    const debounce = window.setTimeout(
      () => setSettledSearch(search.trim()),
      250,
    )
    return () => window.clearTimeout(debounce)
  }, [search])
  const raw = params.get('status') ?? 'active'
  const requestedStatus = raw === 'completed' ? 'closed' : raw
  const status: ProjectStatusFilter =
    projectStatuses.find((entry) => entry.id === requestedStatus)?.id ??
    'active'
  const requestedPage = Number(params.get('page'))
  const page =
    Number.isSafeInteger(requestedPage) && requestedPage > 0
      ? Math.min(requestedPage, 2_147_483_647)
      : 1
  const portfolio = usePortfolioProjects(
    orgId,
    scope,
    status,
    settledSearch,
    page,
  )
  const rows = portfolio.data?.rows ?? []
  const details = usePortfolioProjectDetails(
    orgId,
    rows.map((row) => row.id),
  )
  const manageable = useManageableWorkspaces(orgId, context.workspaces)
  const returnParams = new URLSearchParams(params)
  if (orgId) returnParams.set('org', orgId)
  const projectsPath = '/projects?' + returnParams.toString()
  useEffect(() => {
    if (orgId) rememberProjectsPath(orgId, projectsPath)
  }, [orgId, projectsPath])

  const setFilter = (key: string, value: string) =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old)
        next.delete('ws')
        if (key !== 'workspace' && scope) next.set('workspace', scope)
        if (key !== 'page') next.delete('page')
        if (value) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: key === 'q' },
    )
  const restore = useMutation({
    mutationFn: async (project: PortfolioProject) => {
      const { data, error } = await supabase.rpc('restore_archived_project', {
        p_project_id: project.id,
      })
      if (error) throw error
      return data as { code: string | null; codeChanged: boolean }
    },
    onSuccess: async (result, project) => {
      toast.success(
        result.codeChanged
          ? 'Project restored with code ' + result.code
          : 'Project restored',
      )
      await Promise.all(
        [
          ['project-portfolio'],
          ['project-portfolio-details'],
          ['overview-project'],
          ['overview-hub'],
          ['home'],
          ['studio-overview'],
          ['home-project-updates'],
          ['shared-projects'],
          qk.project(project.id),
          qk.projects(project.workspace_id),
        ].map((queryKey) => qc.invalidateQueries({ queryKey })),
      )
    },
    onError: (error) => toast.error(humanizeError(error)),
  })
  async function restoreProject(project: PortfolioProject) {
    if (
      await confirm({
        title: 'Restore this project?',
        description:
          'Work and decisions will be available again. If the old code is in use, the project gets a numbered code.',
        confirmLabel: 'Restore project',
      })
    )
      restore.mutate(project)
  }

  if (context.isLoading)
    return (
      <p role="status" className="management-page">
        Loading projects…
      </p>
    )

  if (context.isError || !orgId)
    return (
      <div className="management-page">
        <h1>Projects</h1>
        <p role="alert">Could not load your organisation.</p>
        <button
          className="management-button"
          onClick={() => void context.refresh()}
        >
          Retry
        </button>
      </div>
    )

  const workspaces = portfolio.data?.workspaces ?? []
  const selectedWorkspace = workspaces.find(
    (workspace) => workspace.id === scope,
  )
  const counts = portfolio.data?.counts
  const allowedWorkspaces = context.workspaces.filter((workspace) =>
    manageable.data?.includes(workspace.id),
  )
  const active = counts?.active ?? 0
  const displayPage = portfolio.data?.page ?? page
  const pageCount = portfolio.data?.pages ?? 1
  const visibleTabs = projectStatuses.filter(
    (tab) =>
      tab.id !== 'archived' ||
      context.isMember ||
      status === 'archived' ||
      Boolean(counts?.archived),
  )
  const showArchive = status === 'archived'

  return (
    <div className="management-page">
      <header className="management-heading">
        <div>
          <h1>Projects</h1>
          {counts && (
            <p>
              {active} active {active === 1 ? 'project' : 'projects'}
              {selectedWorkspace ? ' in ' + selectedWorkspace.name : ''}
            </p>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {context.isAdmin && (
            <button
              className="management-button"
              onClick={() => setCreating('workspace')}
            >
              New workspace
            </button>
          )}
          {(context.isAdmin || allowedWorkspaces.length > 0) && (
            <button
              className="management-button management-primary"
              disabled={manageable.isLoading || manageable.isError}
              onClick={() => setCreating('project')}
            >
              <Plus size={17} aria-hidden="true" /> New project
            </button>
          )}
        </div>
      </header>
      <div className="project-toolbar">
        <div
          role="tablist"
          aria-label="Project status"
          className="project-status-track"
        >
          {visibleTabs.map((tab, index) => (
            <button
              key={tab.id}
              ref={(element) => {
                tabs.current[index] = element
              }}
              role="tab"
              id={'project-status-' + tab.id}
              aria-selected={status === tab.id}
              aria-controls="project-results"
              tabIndex={status === tab.id ? 0 : -1}
              onClick={() => setFilter('status', tab.id)}
              onKeyDown={(event) => {
                const last = visibleTabs.length - 1
                const next =
                  event.key === 'ArrowRight'
                    ? (index + 1) % visibleTabs.length
                    : event.key === 'ArrowLeft'
                      ? (index + last) % visibleTabs.length
                      : event.key === 'Home'
                        ? 0
                        : event.key === 'End'
                          ? last
                          : -1
                if (next < 0) return
                event.preventDefault()
                setFilter('status', visibleTabs[next].id)
                tabs.current[next]?.focus()
              }}
            >
              {tab.label}
              {counts && <span>{counts[tab.id]}</span>}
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
              onChange={(event) => setFilter('q', event.target.value)}
            />
          </label>
          {(workspaces.length > 1 || scope) && (
            <label>
              <span className="sr-only">Workspace</span>
              <select
                aria-label="Workspace"
                value={scope}
                onChange={(event) => setFilter('workspace', event.target.value)}
              >
                <option value="">All workspaces</option>
                {workspaces.map((workspace) => (
                  <option key={workspace.id} value={workspace.id}>
                    {workspace.name}
                  </option>
                ))}
                {scope && !selectedWorkspace && (
                  <option value={scope}>
                    {context.workspaces.find(
                      (workspace) => workspace.id === scope,
                    )?.name ?? 'Unavailable workspace'}
                  </option>
                )}
              </select>
            </label>
          )}
        </div>
      </div>
      {manageable.isError && (
        <p role="alert">
          Could not check project creation access.{' '}
          <button
            className="management-text-button"
            onClick={() => void manageable.refetch()}
          >
            Retry
          </button>
        </p>
      )}
      <section
        id="project-results"
        role="tabpanel"
        aria-labelledby={'project-status-' + status}
        aria-busy={
          portfolio.isPending ||
          portfolio.isPlaceholderData ||
          search.trim() !== settledSearch
        }
        tabIndex={0}
        className="management-card"
      >
        {portfolio.isError && !portfolio.data ? (
          <p role="alert" className="management-empty">
            Could not load projects.{' '}
            <button
              className="management-text-button"
              onClick={() => void portfolio.refetch()}
            >
              Retry
            </button>
          </p>
        ) : portfolio.isPending ? (
          <p role="status" className="management-empty">
            Loading projects…
          </p>
        ) : (
          <>
            {details.isError && !details.data && (
              <p role="alert" className="management-empty">
                Could not load phases and next steps.{' '}
                <button
                  className="management-text-button"
                  onClick={() => void details.refetch()}
                >
                  Retry details
                </button>
              </p>
            )}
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
                    <th scope="col">Lead</th>
                    <th scope="col" className="align-right">
                      Updated
                    </th>
                    {showArchive && (
                      <th scope="col" className="align-right">
                        Actions
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((project) => {
                    const base =
                      '/workspace/' +
                      project.workspace_id +
                      '/project/' +
                      project.id
                    const to = withProjectsReturn(
                      base + '/overview',
                      projectsPath,
                    )
                    const info = details.data?.[project.id]
                    const next = info && orderAttention(info.actions)[0]
                    const old =
                      next &&
                      Date.now() - new Date(next.since).getTime() > 7 * 86400000
                    const pendingDetails = details.isPending
                      ? 'Loading…'
                      : 'Unavailable'
                    return (
                      <tr
                        key={project.id}
                        className="project-index-row"
                        onClick={(event) => {
                          if (
                            !(event.target as HTMLElement).closest(
                              'a,button,input,select',
                            ) &&
                            !(
                              event.ctrlKey ||
                              event.metaKey ||
                              event.shiftKey
                            ) &&
                            !window.getSelection()?.toString()
                          )
                            navigate(to)
                        }}
                      >
                        <td>
                          <Link className="project-cell-link" to={to}>
                            <span className="project-cell-name">
                              {project.name}
                            </span>
                            <span className="project-cell-meta">
                              {project.code && (
                                <>
                                  <code>{project.code}</code> ·{' '}
                                </>
                              )}
                              {project.workspace_name}
                              {status === 'all' &&
                                project.status === 'closed' &&
                                ' · Closed'}
                              {status === 'all' &&
                                project.status === 'on_hold' &&
                                ' · On hold'}
                            </span>
                          </Link>
                        </td>
                        <td>
                          {info ? (
                            <span className="management-phase">
                              {info.phase}
                            </span>
                          ) : (
                            <span className="management-muted">
                              {pendingDetails}
                            </span>
                          )}
                        </td>
                        <td>
                          {showArchive ? (
                            <span className="management-muted">Archived</span>
                          ) : next ? (
                            <>
                              <Link
                                className="management-text-button inline-flex items-center"
                                to={withProjectsReturn(next.to, projectsPath)}
                              >
                                {next.title}
                              </Link>
                              <div
                                className={
                                  old ? 'management-aged' : 'management-muted'
                                }
                              >
                                {next.canAct
                                  ? 'You can act'
                                  : next.responsible
                                    ? 'Waiting on ' + next.responsible
                                    : 'Waiting on others'}
                                {' · '}
                                {waitingAge(next.since, Date.now()).replace(
                                  /^Waiting /,
                                  'waiting ',
                                )}
                              </div>
                            </>
                          ) : info?.readyToIssue ? (
                            <>
                              <Link
                                className="management-text-button inline-flex items-center"
                                to={withProjectsReturn(
                                  base + '/delivery',
                                  projectsPath,
                                )}
                              >
                                Issue final package
                              </Link>
                              <div className="management-muted">
                                {info.canIssue
                                  ? 'You can act'
                                  : 'Waiting on project leadership'}
                              </div>
                            </>
                          ) : (
                            <span className="management-muted">
                              {info ? 'No pending next step' : pendingDetails}
                            </span>
                          )}
                        </td>
                        <td>{info?.lead ?? pendingDetails}</td>
                        <td className="align-right management-updated">
                          <time
                            dateTime={project.updated_at}
                            title={absolute(project.updated_at)}
                          >
                            {relative(project.updated_at)}
                          </time>
                        </td>
                        {showArchive && (
                          <td className="align-right">
                            <button
                              className="management-button"
                              aria-label={`Restore ${project.name}`}
                              disabled={restore.isPending}
                              onClick={() => void restoreProject(project)}
                            >
                              Restore
                            </button>
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {!rows.length && (
              <p className="management-empty">
                {settledSearch
                  ? 'No projects match your search.'
                  : scope && status === 'all'
                    ? 'No projects in this workspace.'
                    : projectStatuses.find((tab) => tab.id === status)?.empty}
              </p>
            )}
            {pageCount > 1 && (
              <nav
                aria-label="Projects pagination"
                className="flex flex-wrap items-center justify-end gap-3 border-t px-4 py-3"
              >
                <span className="management-muted">
                  Page {displayPage} of {pageCount}
                </span>
                <button
                  type="button"
                  className="management-button"
                  disabled={portfolio.isPlaceholderData || displayPage <= 1}
                  onClick={() =>
                    setFilter(
                      'page',
                      displayPage <= 2 ? '' : String(displayPage - 1),
                    )
                  }
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="management-button"
                  disabled={
                    portfolio.isPlaceholderData || displayPage >= pageCount
                  }
                  onClick={() => setFilter('page', String(displayPage + 1))}
                >
                  Next
                </button>
              </nav>
            )}
          </>
        )}
      </section>
      {creating && (
        <Suspense fallback={<p role="status">Loading form…</p>}>
          {creating === 'project' ? (
            <OrganizationNewProject
              orgId={orgId}
              workspaces={allowedWorkspaces}
              open
              onOpenChange={(open) => {
                if (!open) setCreating(null)
              }}
            />
          ) : (
            <NewWorkspaceDialog
              organizationId={orgId}
              open
              onOpenChange={(open) => {
                if (!open) setCreating(null)
              }}
              onCreated={(id) => {
                void qc.invalidateQueries({ queryKey: ['project-portfolio'] })
                navigate(
                  '/projects?' +
                    new URLSearchParams({ org: orgId, workspace: id }),
                )
              }}
            />
          )}
        </Suspense>
      )}
    </div>
  )
}
