import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import {
  FileText,
  ClipboardCheck,
  CheckCheck,
  Users,
  Library,
  FileInput,
  Plus,
  ArrowRight,
} from 'lucide-react'
import { useNavigationContext } from '@/shell/navigationContext'
import { useSession } from '@/auth/SessionProvider'
import { FullPageLoader } from '@/ui/full-page-loader'
import { relative, absolute } from '@/lib/formatDate'
import { attentionLabels, orderAttention, useOverviewHub } from './hub'
import {
  useHomeProfile,
  useManageableWorkspaces,
  useProjectUpdates,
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
  const { org_id } = useParams(),
    context = useNavigationContext(),
    orgId = org_id ?? context.organizationId,
    { user } = useSession(),
    profile = useHomeProfile(),
    overview = useOverviewHub(orgId,undefined,!context.isAdmin),
    updates = useProjectUpdates(orgId),
    manageable = useManageableWorkspaces(orgId, context.workspaces)
  const [now, setNow] = useState(() => new Date()),
    [tab, setTab] = useState<HomeTab>('mine'),
    [limit, setLimit] = useState(6),
    [creating, setCreating] = useState(false),
    tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const reviewIds = (overview.data?.projects ?? []).flatMap((p) =>
      p.summary.actions
        .filter((a) => a.kind === 'review')
        .map((a) => a.id.replace(/^review-/, '')),
    ),
    assignments = useReviewAssignments(orgId, reviewIds)
  if (overview.isLoading || context.isLoading)
    return <FullPageLoader label="Loading overview" />
  if (overview.isError || !overview.data)
    return (
      <div className="org-home">
        <h1>Overview unavailable</h1>
        <p role="alert">Could not load your organisation overview.</p>
        <button className="home-button" onClick={() => void overview.refetch()}>
          Try again
        </button>
      </div>
    )
  const data = overview.data,
    queues = homeQueues(data, assignments.data ?? [], assignments.isSuccess),
    rows = orderAttention(queues[tab]),
    timestamp = new Map(updates.data?.map((p) => [p.id, p.updated_at]) ?? []),
    projects = data.projects
      .filter((p) => timestamp.has(p.id))
      .sort((a, b) => timestamp.get(b.id)!.localeCompare(timestamp.get(a.id)!))
      .slice(0, 5)
  const displayName =
      profile.data ??
      user?.user_metadata?.display_name ??
      user?.user_metadata?.full_name,
    name =
      (typeof displayName === 'string'
        ? displayName.trim().split(/\s+/)[0]
        : '') || 'there',
    available = context.workspaces.filter((w) =>
      manageable.data?.includes(w.id),
    ),
    canCreate = context.isAdmin || available.length > 0
  const selectTab = (id: HomeTab) => {
    setTab(id)
    setLimit(6)
  }
  return (
    <div className="org-home">
      <header className="home-heading">
        <div>
          <h1>
            {greeting(now.getHours())}, {name}
          </h1>
          <p className="home-summary">
            {assignments.isSuccess
              ? homeSummary(queues.mine.length, queues.waiting.length)
              : assignments.isError
                ? 'Some assignment details are unavailable.'
                : 'Checking what needs attention…'}
          </p>
        </div>
        {canCreate && (
          <button
            className="home-button home-primary"
            disabled={manageable.isLoading || manageable.isError}
            onClick={() => setCreating(true)}
          >
            <Plus size={17} aria-hidden="true" />
            New project
          </button>
        )}
      </header>
      {manageable.isError && (
        <p role="alert">
          Could not check project creation access.{' '}
          <button
            className="auth-link"
            onClick={() => void manageable.refetch()}
          >
            Retry
          </button>
        </p>
      )}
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
                <span
                  className={
                    'home-count ' + (queues[t.id].length ? 'has-count' : '')
                  }
                >
                  {queues[t.id].length}
                </span>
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
          {assignments.isError && (
            <p role="alert" className="home-empty">
              Could not check reviewer assignments.{' '}
              <button
                className="auth-link"
                onClick={() => void assignments.refetch()}
              >
                Retry
              </button>
            </p>
          )}
          {tab === 'missing' && !assignments.isSuccess ? (
            <p className="home-empty" role="status">
              {assignments.isError
                ? 'Missing-team results are unavailable.'
                : 'Checking team assignments…'}
            </p>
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
                          {task.projectName} ·{' '}
                          {task.typeLabel ?? attentionLabels[task.kind]}
                          {task.since && (
                            <>
                              {' '}
                              ·{' '}
                              <span
                                className={aged ? 'home-aged' : undefined}
                                title={absolute(task.since)}
                              >
                                {waitingAge(task.since, now.getTime())}
                              </span>
                            </>
                          )}
                          {!task.since && ' · Waiting for assignment'}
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
            <p className="home-empty">
              {homeTabs.find((t) => t.id === tab)!.empty}
            </p>
          )}
        </div>
      </section>
      <section aria-labelledby="home-projects">
        <div className="home-project-heading">
          <h2 id="home-projects">Projects</h2>
          <Link
            to={`/projects?org=${data.organizationId}`}
            className="home-all-projects"
          >
            All projects
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
        <div className="home-card">
          {updates.isLoading ? (
            <p className="home-empty" role="status">
              Loading recent projects…
            </p>
          ) : updates.isError ? (
            <p className="home-empty" role="alert">
              Could not load recent projects.{' '}
              <button
                className="auth-link"
                onClick={() => void updates.refetch()}
              >
                Retry
              </button>
            </p>
          ) : projects.length ? (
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
                    {data.workspaces.length > 1 && (
                      <th scope="col">Workspace</th>
                    )}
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
                        {data.workspaces.length > 1 && (
                          <td>{p.workspaceName}</td>
                        )}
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
                          <time
                            dateTime={timestamp.get(p.id)}
                            title={absolute(timestamp.get(p.id))}
                          >
                            {relative(timestamp.get(p.id))}
                          </time>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="home-empty">
              No projects yet. Create your first project to get started.
            </p>
          )}
        </div>
      </section>
      {creating && (
        <Suspense fallback={<p role="status">Loading project form…</p>}>
          <OrganizationNewProject
            orgId={data.organizationId}
            workspaces={available}
            open={creating}
            onOpenChange={setCreating}
          />
        </Suspense>
      )}
    </div>
  )
}
