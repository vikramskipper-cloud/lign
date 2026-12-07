import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import {
  FileText,
  ClipboardCheck,
  CheckCheck,
  Users,
  Library,
  FileInput,
  Plus,
  ArrowRight,
  CheckCircle2,
} from 'lucide-react'
import { useNavigationContext } from '@/shell/navigationContext'
import type { WorkspaceRow } from '@/shell/queries'
import { useSession } from '@/auth/SessionProvider'
import { FullPageLoader } from '@/ui/full-page-loader'
import { relative, absolute } from '@/lib/formatDate'
import {
  usePortfolioProjectDetails,
  usePortfolioProjects,
} from '@/features/projects/portfolio'
import { attentionLabels, orderAttention, useOverviewHub } from './hub'
import {
  useHomeProfile,
  useManageableWorkspaces,
  useReviewAssignments,
} from './homeQueries'
import {
  greeting,
  homeQueues,
  homeSummary,
  homeTabs,
  waitingAge,
  type HomeTab,
  type HomeTask,
} from './homeModel'
import './home.css'
import { StudioOverview } from './StudioOverview'
const OrganizationNewProject = lazy(
  () => import('@/features/projects/OrganizationNewProject'),
)
const icons = {
  brief: FileText,
  proposal: FileText,
  internal_signoff: CheckCheck,
  review: ClipboardCheck,
  approval: CheckCheck,
  library: Library,
  submission: FileInput,
}
const initialTaskLimit = 4

function taskVerb(task: HomeTask) {
  if (task.verb) return task.verb
  switch (task.kind) {
    case 'brief':
      return 'Open brief'
    case 'proposal':
      return 'Open proposal'
    case 'approval':
      return task.canAct ? 'Approve' : 'View approval'
    case 'review':
      return task.canAct ? 'Review' : 'View review'
    case 'internal_signoff':
    case 'library':
      return task.canAct ? 'Review' : 'View review'
    case 'submission':
      return 'Open submission'
  }
}
export default function OrganizationHome() {
  const context = useNavigationContext()
  const [params] = useSearchParams()
  const orgId = context.organizationId
  const scope = params.get('workspace') ?? params.get('ws')
  if (context.isLoading) return <FullPageLoader label="Loading overview" />
  if (!orgId) return <p className="org-home">No studio selected.</p>

  const workspace = context.workspaces.find(
    (w) => w.id === scope && w.status === 'active' && w.organization_id === orgId,
  )
  if (scope && !workspace) {
    return (
      <div className="org-home">
        <header>
          <h1>Workspace unavailable</h1>
          <p className="home-summary">Choose an available workspace to see its overview.</p>
        </header>
        <div>
          <Link className="home-button" to={`/overview?org=${orgId}`}>
            All workspaces
          </Link>
        </div>
      </div>
    )
  }
  return (
    <Home
      key={workspace?.id ?? orgId}
      orgId={orgId}
      workspace={workspace}
      workspaces={workspace ? [workspace] : context.workspaces}
      isAdmin={context.isAdmin}
    />
  )
}

function Home({
  orgId,
  workspace,
  workspaces,
  isAdmin,
}: {
  orgId: string
  workspace?: WorkspaceRow
  workspaces: WorkspaceRow[]
  isAdmin: boolean
}) {
  const { user } = useSession(),
    profile = useHomeProfile(),
    overview = useOverviewHub(orgId, workspace?.id, !isAdmin),
    recent = usePortfolioProjects(orgId, workspace?.id ?? '', workspace ? 'all' : 'active', '', 1),
    projects = recent.data?.rows.slice(0, 5) ?? [],
    details = usePortfolioProjectDetails(
      orgId,
      workspace ? projects.map((project) => project.id) : [],
    ),
    manageable = useManageableWorkspaces(orgId, workspaces)
  const [now, setNow] = useState(() => new Date()),
    [tab, setTab] = useState<HomeTab>('mine'),
    [limit, setLimit] = useState(initialTaskLimit),
    [creating, setCreating] = useState(false),
    tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const overviewData = overview.data
  const queueProjects = overviewData?.projects.filter((project) => workspace || project.status !== 'closed') ?? []
  const reviewIds = queueProjects.flatMap((p) =>
      p.summary.actions
        .filter((a) => a.kind === 'review')
        .map((a) => a.id.replace(/^review-/, '')),
    ),
    assignments = useReviewAssignments(orgId, reviewIds)
  const queues =
      overviewData && assignments.isSuccess
        ? homeQueues({ ...overviewData, projects: queueProjects }, assignments.data, true)
        : undefined,
    isOverdue = (task: HomeTask) =>
      Boolean(task.dueAt && new Date(task.dueAt).getTime() < now.getTime()),
    rows = queues
      ? orderAttention(queues[tab]).sort(
          (a, b) => Number(isOverdue(b)) - Number(isOverdue(a)),
        )
      : [],
    failedQueue = overview.isError
      ? overview
      : assignments.isError ? assignments : null,
    showWorkspace = !workspace && (
      (recent.data?.workspaces.length ?? 0) > 1 ||
      new Set(projects.map((project) => project.workspace_id)).size > 1
    )
  const displayName =
      profile.data ??
      user?.user_metadata?.display_name ??
      user?.user_metadata?.full_name,
    name =
      (typeof displayName === 'string'
        ? displayName.trim().split(/\s+/)[0]
        : '') || 'there',
    available = workspaces.filter((w) =>
      manageable.data?.includes(w.id),
    ),
    canCreate = isAdmin || available.length > 0
  const projectFilters = new URLSearchParams({ org: orgId })
  if (workspace) projectFilters.set('workspace', workspace.id)
  const newProject = canCreate ? (
    <button
      className="home-button home-primary"
      disabled={manageable.isLoading || manageable.isError}
      onClick={() => setCreating(true)}
    >
      <Plus size={17} aria-hidden="true" />
      New project
    </button>
  ) : null
  const creationDialog = creating && (
    <Suspense fallback={<p role="status">Loading project form…</p>}>
      <OrganizationNewProject
        orgId={orgId}
        workspaces={available}
        open={creating}
        onOpenChange={setCreating}
      />
    </Suspense>
  )
  const creationError = manageable.isError && (
    <p role="alert">
      Could not check project creation access.{' '}
      <button className="auth-link" onClick={() => void manageable.refetch()}>
        Retry
      </button>
    </p>
  )
  const selectTab = (id: HomeTab) => {
    setTab(id)
    setLimit(initialTaskLimit)
  }
  if (!workspace) {
    return (
      <>
        <StudioOverview
          orgId={orgId}
          name={name}
          now={now}
          queues={queues}
          retryQueue={failedQueue ? () => void failedQueue.refetch() : undefined}
          data={overview.data}
          projects={recent}
          newProject={newProject}
          canInvite={canCreate}
          creationError={creationError}
        />
        {creationDialog}
      </>
    )
  }
  return (
    <div className="org-home">
      <header className="home-heading">
        <div>
          <h1>
            {workspace?.name ?? `${greeting(now.getHours())}, ${name}`}
          </h1>
          <p className="home-summary">
            {failedQueue
              ? 'Attention counts are temporarily unavailable.'
              : queues
                ? homeSummary(queues.mine.length, queues.waiting.length)
                : 'Checking what needs attention…'}
          </p>
        </div>
        {newProject}
      </header>
      {creationError}
      <section className="home-card" aria-labelledby="whats-next">
        <div className="home-queue-heading">
          <h2 id="whats-next">What's next</h2>
          <div
            role="tablist"
            aria-label="What needs attention"
            className="home-tabs"
          >
            {homeTabs.map((t, i) => (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[i] = el
                }}
                id={'home-tab-' + t.id}
                role="tab"
                aria-selected={tab === t.id}
                aria-controls="home-task-panel"
                tabIndex={tab === t.id ? 0 : -1}
                onClick={() => selectTab(t.id)}
                onKeyDown={(e) => {
                  let index = i
                  if (e.key === 'ArrowRight') index = (i + 1) % 3
                  else if (e.key === 'ArrowLeft') index = (i + 2) % 3
                  else if (e.key === 'Home') index = 0
                  else if (e.key === 'End') index = 2
                  else return
                  e.preventDefault()
                  selectTab(homeTabs[index].id)
                  tabRefs.current[index]?.focus()
                }}
              >
                {t.label}
                {!failedQueue && queues && (
                  <span className={'home-count ' + (queues[t.id].length ? 'has-count' : '')}>
                    {queues[t.id].length}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
        <div
          id="home-task-panel"
          role="tabpanel"
          aria-labelledby={'home-tab-' + tab}
          tabIndex={0}
        >
          {failedQueue ? (
            <div className="home-empty" role="alert">
              Could not load what's next.{' '}
              <button className="home-retry" onClick={() => void failedQueue.refetch()}>
                Try again
              </button>
            </div>
          ) : !queues ? (
            <p className="home-empty" role="status">Loading what’s next…</p>
          ) : rows.length ? (
            <>
              <ul className="home-task-list">
                {rows.slice(0, limit).map((task) => {
                  const Icon = task.typeLabel ? Users : icons[task.kind],
                    aged =
                      task.since &&
                      now.getTime() - new Date(task.since).getTime() >
                        7 * 86400000
                  return (
                    <li key={task.id} className="home-task-row">
                      <span className="home-icon-tile" aria-hidden="true">
                        <Icon size={18} />
                      </span>
                      <div className="home-task-copy">
                        <p className="home-task-title">{task.title}</p>
                        <p className="home-task-meta">
                          {[
                            task.projectName,
                            workspace ? undefined : task.workspaceName,
                            task.typeLabel ?? attentionLabels[task.kind],
                          ].filter(Boolean).join(' · ')}
                        </p>
                        <p className="home-task-meta">
                          {tab === 'missing'
                            ? 'Needs assignment'
                            : task.canAct
                              ? 'You'
                              : task.responsible}
                          {task.since && (
                            <>
                              {' · '}
                              <span
                                className={aged ? 'home-aged' : undefined}
                                title={absolute(task.since)}
                              >
                                {waitingAge(task.since, now.getTime())}
                              </span>
                            </>
                          )}
                          {isOverdue(task) && (
                            <span className="home-aged" title={absolute(task.dueAt ?? undefined)}>
                              {' · Overdue'}
                            </span>
                          )}
                        </p>
                      </div>
                      <Link
                        className="home-button home-task-action"
                        to={task.to}
                      >
                        {taskVerb(task)}
                        <ArrowRight size={14} aria-hidden="true" />
                      </Link>
                    </li>
                  )
                })}
              </ul>
              {rows.length > limit && (
                <button
                  className="home-more"
                  onClick={() => setLimit((n) => n + 10)}
                >
                  Show more ({rows.length - limit})
                </button>
              )}
            </>
          ) : (
            <p className="home-empty home-queue-empty">
              {tab === 'mine' && <CheckCircle2 size={20} aria-hidden="true" />}
              {homeTabs.find((t) => t.id === tab)!.empty}
            </p>
          )}
        </div>
      </section>
      <section aria-labelledby="home-projects">
        <div className="home-project-heading">
          <h2 id="home-projects">Projects</h2>
          <Link
            to={`/projects?${projectFilters}`}
            className="home-all-projects"
          >
            {workspace ? 'View workspace projects' : 'All projects'}
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
        <div className="home-card">
          {recent.isLoading ? (
            <p className="home-empty" role="status">
              Loading recent projects…
            </p>
          ) : recent.isError ? (
            <div className="home-empty" role="alert">
              Could not load recent projects.{' '}
              <button
                className="home-retry"
                onClick={() => void recent.refetch()}
              >
                Try again
              </button>
            </div>
          ) : projects.length ? (
            <>
              {details.isError && (
                <div className="home-project-notice" role="alert">
                  Project phases and leads could not refresh.{' '}
                  <button className="home-retry" onClick={() => void details.refetch()}>
                    Try again
                  </button>
                </div>
              )}
              <div
                className="home-table-scroll"
                role="region"
                aria-label="Recent projects"
                tabIndex={0}
              >
                <table className="home-project-table">
                  <thead>
                    <tr>
                      <th scope="col">Project</th>
                      {showWorkspace && (
                        <th scope="col">Workspace</th>
                      )}
                      <th scope="col">Phase</th>
                      <th scope="col">Lead</th>
                      <th scope="col" className="home-updated">
                        Updated
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {projects.map((p) => {
                      const detail = details.data?.[p.id]
                      return (
                        <tr key={p.id}>
                          <td>
                            <Link
                              to={`/workspace/${p.workspace_id}/project/${p.id}/overview`}
                            >
                              {p.name}
                            </Link>
                          </td>
                          {showWorkspace && (
                            <td>{p.workspace_name}</td>
                          )}
                          <td>
                            {detail?.phase ? (
                              <span className="home-phase">{detail.phase}</span>
                            ) : '—'}
                          </td>
                          <td>{detail?.lead ?? '—'}</td>
                          <td className="home-updated">
                            <time
                              dateTime={p.updated_at}
                              title={absolute(p.updated_at)}
                            >
                              {relative(p.updated_at)}
                            </time>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className="home-empty">
              {workspace
                ? 'No projects in this workspace yet.'
                : 'No projects yet. Create your first project to get started.'}
            </p>
          )}
        </div>
      </section>
      {creationDialog}
    </div>
  )
}
