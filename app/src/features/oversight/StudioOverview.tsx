import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import * as Tabs from '@radix-ui/react-tabs'
import { useSession } from '@/auth/SessionProvider'
import { ArrowRight, CheckCircle2, Eye, FileText, Library, PenLine, Users } from 'lucide-react'
import { Skeleton } from '@/ui/skeleton'
import { useMainLoading } from '@/shell/mainLoading'
import { Badge } from '@/ui/badge'
import { Modal } from '@/ui/dialog'
import { absolute, relative } from '@/lib/formatDate'
import { profileInitials } from '@/lib/profileInitials'
import { groupStudioActivity, type StudioEvent } from './studioActivity'
import {
  usePortfolioProjectDetails,
  usePortfolioProjects,
} from '@/features/projects/portfolio'
import { orderAttention, type AttentionItem, type OverviewHub } from './hub'
import { greeting, waitingAge, type homeQueues, type HomeTask } from './homeModel'
import type { WorkspaceRow } from '@/shell/queries'
import {
  useWorkspaceOverviewDetails,
  WorkspaceCard,
  WorkspaceInvite,
  WorkspaceSetup,
} from './WorkspaceOverviewDetails'

import {
  OverviewActivitySkeleton,
  OverviewProjectsSkeleton,
  OverviewQueueSkeleton,
  OverviewRetry,
  OverviewSummarySkeleton,
  OverviewWorkspaceSkeleton,
  useOverviewSkeleton,
  useSlowOverview,
} from './OverviewLoading'

type Queues = ReturnType<typeof homeQueues>
type QueueTab = { id: string; label: string; tasks: HomeTask[] }
const stageNames = ['Brief', 'Proposal', 'Design', 'Delivery'] as const
const taskLabels = {
  brief: { icon: FileText, stage: 'Brief', action: 'Open brief' },
  proposal: { icon: FileText, stage: 'Proposal', action: 'Open proposal' },
  internal_signoff: { icon: PenLine, stage: 'Design', action: 'Open design' },
  review: { icon: Eye, stage: 'Design', action: 'Open review' },
  approval: { icon: PenLine, stage: 'Design', action: 'Open approval' },
  submission: { icon: FileText, stage: 'Design', action: 'Open submission' },
  library: { icon: Library, stage: null, action: 'Open collection' },
}

function waitingParty(task: AttentionItem) {
  // A reviewer or a standalone approval request can include both internal
  // members and stakeholders. The overview only carries their display names.
  if (task.audience === 'reviewers' || task.id.startsWith('approval-')) return 'other'
  return task.audience
}

function queueGroups(queues: Queues) {
  const awaiting = queues.waiting.some((task) => waitingParty(task) === 'other')
    ? [{ id: 'waiting', label: 'Waiting on others', tasks: queues.waiting }]
    : [
        { id: 'client', label: 'Waiting on client', tasks: queues.waiting.filter((task) => waitingParty(task) === 'client') },
        { id: 'team', label: 'Waiting on team', tasks: queues.waiting.filter((task) => waitingParty(task) === 'team') },
      ]
  return [
    { id: 'mine', label: 'Needs you', tasks: queues.mine },
    ...awaiting,
    { id: 'missing', label: 'Missing team', tasks: queues.missing },
  ].filter((tab) => tab.tasks.length)
}

function StudioSummary({ groups }: { groups: QueueTab[] }) {
  if (!groups.length) {
    return (
      <p className="studio-caught-up">
        <CheckCircle2 size={20} aria-hidden="true" />
        You're all caught up. Nothing is waiting on you or anyone else.
      </p>
    )
  }
  return (
    <p className="studio-summary">
      {groups.map(({ id, tasks }, index) => {
        const count = tasks.length
        const missing = new Set(tasks.map((task) => task.projectId)).size
        const copy = id === 'mine' ? <strong>{count} {count === 1 ? 'decision needs' : 'decisions need'} you</strong>
          : id === 'client' ? `${count} waiting on a client`
          : id === 'team' ? `${count} waiting on the team`
          : id === 'missing' ? `${missing} ${missing === 1 ? 'project' : 'projects'} missing a team`
          : `${count} waiting on others`
        return <span key={id}>{index > 0 && ' · '}{copy}</span>
      })}
    </p>
  )
}

function WaitTime({ since, now }: { since: string; now: Date }) {
  if (!since) return null
  const age = now.getTime() - new Date(since).getTime()
  return (
    <time dateTime={since} title={absolute(since)} className={age > 7 * 86400000 ? 'studio-aged' : undefined}>
      {waitingAge(since, now.getTime()).replace(/^Waiting /, 'waiting ')}
    </time>
  )
}

function StudioQueue({ groups, now, scoped }: { groups: QueueTab[]; now: Date; scoped: boolean }) {
  const [requested, setRequested] = useState<string>()
  const [limit, setLimit] = useState(4)
  const selected = groups.find((group) => group.id === requested) ?? groups[0]
  const rows = orderAttention(selected.tasks)
  const select = (id: string) => {
    setRequested(id)
    setLimit(4)
  }
  return (
    <section className="home-card" aria-labelledby="whats-next">
      <div className="home-queue-heading">
        <h2 id="whats-next">What's next</h2>
        <div className="home-tabs" role="tablist" aria-label="What needs attention">
          {groups.map(({ id, label, tasks }, index) => (
            <button
              key={id}
              id={'home-tab-' + id}
              role="tab"
              aria-selected={selected.id === id}
              aria-controls="home-task-panel"
              tabIndex={selected.id === id ? 0 : -1}
              onClick={() => select(id)}
              onKeyDown={(event) => {
                const size = groups.length
                const target = event.key === 'ArrowRight' ? (index + 1) % size
                  : event.key === 'ArrowLeft' ? (index + size - 1) % size
                  : event.key === 'Home' ? 0
                  : event.key === 'End' ? size - 1 : -1
                if (target < 0) return
                event.preventDefault()
                select(groups[target].id)
                event.currentTarget.parentElement?.querySelectorAll('button')[target]?.focus()
              }}
            >
              {label}<span className="home-count has-count">{tasks.length}</span>
            </button>
          ))}
        </div>
      </div>
      <div id="home-task-panel" role="tabpanel" aria-labelledby={'home-tab-' + selected.id} tabIndex={0}>
        <ul className="home-task-list">
          {rows.slice(0, limit).map((task) => {
            const label = taskLabels[task.kind]
            const Icon = task.typeLabel ? Users : label.icon
            const title = task.title.replace(/^Design review(?= ·)/, 'Review the design')
              .replace(/^Design approval(?= ·)/, 'Approve the design')
              .replace(/^Internal sign-off(?= ·)/, 'Sign off on the design')
            return (
              <li className="home-task-row" key={task.id}>
                <span className="home-icon-tile" aria-hidden="true"><Icon size={19} /></span>
                <div className="home-task-copy">
                  <p className="home-task-title">{title}</p>
                  <p className="home-task-meta">
                    {[task.projectName, scoped ? null : task.workspaceName, task.typeLabel ?? label.stage].filter(Boolean).join(' · ')}
                    {task.since && <> · <WaitTime since={task.since} now={now} /></>}
                  </p>
                </div>
                <Link className="home-button home-task-action" to={task.to}>
                  {task.verb ?? label.action}<ArrowRight size={14} aria-hidden="true" />
                </Link>
              </li>
            )
          })}
        </ul>
        {rows.length > limit && (
          <button className="home-more" onClick={() => setLimit((n) => n + 10)}>
            Show more ({rows.length - limit})
          </button>
        )}
      </div>
    </section>
  )
}

function Stage({ phase }: { phase?: string }) {
  const index = phase === 'Requirements & references' ? 0
    : phase === 'Design proposal' ? 1
    : phase === 'Detailed design' ? 2
    : phase === 'Design signed off' || phase === 'Delivered' ? 3 : -1
  if (index === -1) return <span aria-label="Stage unavailable">—</span>
  return (
    <div className="studio-stage">
      <span className="studio-stage-bar" aria-hidden="true">
        {stageNames.map((name, i) => <span key={name} data-reached={i <= index} />)}
      </span>
      {stageNames[index]}
    </div>
  )
}

const projectSegments = [
  { status: 'active', label: 'In progress', empty: 'No projects in progress.' },
  { status: 'closed', label: 'Completed', empty: 'No completed projects yet.' },
] as const
type OverviewProjectStatus = (typeof projectSegments)[number]['status']

function readProjectSegment(key: string): OverviewProjectStatus | undefined {
  try {
    const stored = sessionStorage.getItem(key)
    if (stored === 'active' || stored === 'closed') return stored
  } catch {
    // The tabs still work when session storage is unavailable.
  }
}

function OverviewProjects({
  orgId, workspaceId, query, actionsByProject, now,
}: {
  orgId: string
  workspaceId?: string
  query: ReturnType<typeof usePortfolioProjects>
  actionsByProject: Map<string, AttentionItem[]>
  now: Date
}) {
  const { user } = useSession()
  const storageKey = `lign.overview.projects.${user?.id}.${orgId}.${workspaceId ?? 'all'}`
  const [choice, setChoice] = useState(() => readProjectSegment(storageKey))
  const activeCount = query.data?.counts.active ?? 0
  const completedCount = query.data?.counts.closed ?? 0
  const hasTabs = activeCount > 0 || completedCount > 0
  const status = hasTabs ? choice ?? (activeCount === 0 ? 'closed' : 'active') : 'active'
  const select = (value: string) => {
    if (value !== 'active' && value !== 'closed') return
    setChoice(value)
    try {
      sessionStorage.setItem(storageKey, value)
    } catch {
      // Selection still works for this view.
    }
  }
  const showingCompleted = status === 'closed'
  const completed = usePortfolioProjects(showingCompleted && completedCount ? orgId : undefined, workspaceId ?? '', 'closed', '', 1)
  // The portfolio already orders rows newest first by the project timestamp.
  const rows = showingCompleted ? completed.data?.rows.slice(0, 5) ?? [] : query.data?.rows ?? []
  const details = usePortfolioProjectDetails(orgId, rows.map((project) => project.id))
  const filters = new URLSearchParams({ org: orgId, status })
  if (workspaceId) filters.set('workspace', workspaceId)
  const projectsPath = '/projects?' + filters
  const segment = showingCompleted ? projectSegments[1] : projectSegments[0]
  const hasResults = showingCompleted ? completedCount > 0 : activeCount > 0
  const panel = !hasResults ? <p className="home-card studio-projects-empty">{segment.empty}</p>
    : showingCompleted && completed.isError && !completed.data ? (
      <OverviewRetry section="completed projects" retry={() => void completed.refetch()} />
    ) : showingCompleted && !completed.data ? (
      <p className="home-card studio-projects-empty" role="status">Loading completed projects…</p>
    ) : rows.length === 0 ? <p className="home-card studio-projects-empty">{segment.empty}</p> : (
      <div className="home-card">
        {details.isError && !details.data && (
          <div className="home-project-notice" role="alert">
            Some project details are unavailable.{' '}
            <button className="home-retry" onClick={() => void details.refetch()}>Try again</button>
          </div>
        )}
        <div className="home-table-scroll" role="region" aria-label={showingCompleted ? 'Completed projects table' : 'In progress projects table'} tabIndex={0}>
          <table className="home-project-table studio-project-table" data-scoped={Boolean(workspaceId)}>
            <thead>
              <tr>
                <th scope="col">Project</th>
                {!workspaceId && <th scope="col">Workspace</th>}
                <th scope="col">{showingCompleted ? 'Delivered' : 'Stage'}</th>
                <th scope="col">{showingCompleted ? 'Lead' : 'Waiting on'}</th>
                <th scope="col" className="home-updated">{showingCompleted ? 'Completed on' : 'Updated'}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((project) => {
                const detail = details.data?.[project.id]
                const actions = actionsByProject.get(project.id) ?? detail?.actions
                const next = showingCompleted ? undefined : orderAttention(actions ?? [])[0]
                const party = next?.canAct ? 'You' : next && waitingParty(next) === 'client' ? 'Client' : next?.responsible || 'Team'
                return (
                  <tr key={project.id}>
                    <td><Link to={`/workspace/${project.workspace_id}/project/${project.id}/overview`}>{project.name}</Link></td>
                    {!workspaceId && <td>{project.workspace_name}</td>}
                    <td>
                      {showingCompleted
                        ? detail?.phase === 'Delivered'
                          ? <Badge variant="success">Delivered</Badge>
                          : <span className="studio-meta" aria-label={detail ? 'Delivery not recorded' : 'Delivery status unavailable'}>—</span>
                        : <Stage phase={detail?.phase} />}
                    </td>
                    <td>
                      {showingCompleted ? detail?.lead || '—'
                        : next ? (
                          <div className="studio-waiting">
                            <Badge variant={next.canAct ? 'brand' : 'neutral'}>{party}</Badge>
                            <WaitTime since={next.since} now={now} />
                          </div>
                        ) : <span className="studio-meta" aria-label="No pending action shown">—</span>}
                    </td>
                    <td className="home-updated">
                      <time dateTime={project.updated_at} title={showingCompleted ? 'Project last updated: ' + absolute(project.updated_at) : absolute(project.updated_at)}>
                        {showingCompleted
                          ? new Date(project.updated_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
                          : relative(project.updated_at)}
                      </time>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {showingCompleted ? (
          <div className="studio-project-footer">
            <Link className="home-all-projects" to={projectsPath}>
              View all completed <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </div>
        ) : (query.data?.total ?? 0) > rows.length && (
          <p className="studio-truncated">Showing {rows.length} of {query.data?.total} projects</p>
        )}
      </div>
    )
  return (
    <Tabs.Root asChild value={status} onValueChange={select}>
      <section aria-labelledby="home-projects">
        <div className="home-project-heading studio-section-heading">
          <h2 id="home-projects">Projects</h2>
          {hasTabs && (
            <Tabs.List className="studio-project-tabs" aria-label="Project status">
              {projectSegments.map(({ status: value, label }) => (
                <Tabs.Trigger key={value} value={value}>
                  {label} <span>{value === 'active' ? activeCount : completedCount}</span>
                </Tabs.Trigger>
              ))}
            </Tabs.List>
          )}
          <Link className="home-all-projects studio-all-projects" to={projectsPath}>
            All projects <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
        {hasTabs ? <Tabs.Content key={status} value={status}>{panel}</Tabs.Content> : panel}
      </section>
    </Tabs.Root>
  )
}

function ActivityList({ events }: { events: ReturnType<typeof groupStudioActivity> }) {
  return (
    <ul className="studio-activity-list">
      {events.map(({ event, detail, count }) => {
        const actor = event.actor?.trim() || 'LIGN'
        return (
          <li key={event.id}>
            <span className="studio-activity-avatar" aria-hidden="true">{profileInitials(actor)}</span>
            <div>
              <p>
                <strong>{actor}</strong> {detail.action}
                {detail.object && <strong>{detail.object}</strong>}{detail.suffix}
                {count > 1 && <span className="studio-meta"> · {count}×</span>}
              </p>
              <p className="studio-meta">
                {event.project}{event.workspace && ` · ${event.workspace}`} · <time dateTime={event.at} title={absolute(event.at)}>{relative(event.at)}</time>
              </p>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function RecentActivity({ events }: { events: StudioEvent[] }) {
  const [expanded, setExpanded] = useState(false)
  const grouped = groupStudioActivity(events)
  return (
    <section aria-labelledby="studio-activity" className="studio-activity">
      <div className="home-project-heading">
        <h2 id="studio-activity">Recent activity</h2>
        {events.length > 0 && (
          <button className="home-all-projects studio-see-all" onClick={() => setExpanded(true)}>See all</button>
        )}
      </div>
      <div className="home-card">
        {events.length
          ? <ActivityList events={grouped.slice(0, 5)} />
          : <p className="home-empty">No recent activity.</p>}
      </div>
      {expanded && (
        <Modal size="lg" title="Recent activity" onClose={() => setExpanded(false)}>
          <ActivityList events={grouped} />
        </Modal>
      )}
    </section>
  )
}

export function StudioOverview({
  orgId, workspace, scoped, scopePending, isAdmin, name, now, queues, queueFailed, overviewFailed,
  retryOverview, retryQueue, retryProjects, retryScope, data, projects, newProject, canInvite, creationError,
}: {
  orgId?: string
  workspace?: WorkspaceRow
  scoped: boolean
  scopePending: boolean
  isAdmin: boolean
  name: string
  now: Date
  queues?: Queues
  queueFailed: boolean
  overviewFailed: boolean
  retryOverview: () => void
  retryQueue: () => void
  retryProjects: () => void
  retryScope: () => void
  data?: OverviewHub
  projects: ReturnType<typeof usePortfolioProjects>
  newProject: (label: string, primary?: boolean) => ReactNode
  canInvite: boolean
  creationError: ReactNode
}) {
  const groups = queues && queueGroups(queues)
  const counts = projects.data?.counts
  const firstRun = counts && counts.all === 0 && counts.archived === 0 && (!workspace || canInvite)
  const active = counts?.active ?? 0
  const decisions = queues?.mine.length ?? 0
  const caughtUp = Boolean(workspace && counts && groups && !groups.length && active === 0 && !firstRun && !queueFailed)
  const { directory, retryDirectory, members, settingsLead, inviting, setInviting } = useWorkspaceOverviewDetails(orgId, workspace, isAdmin)
  const teamDone = members.length > 1 || Boolean(directory.data?.invitations.some((invite) =>
    invite.scope === 'workspace' && invite.workspaceId === workspace?.id,
  ))
  const clientDone = Boolean(directory.data?.people.some((person) =>
    person.projects.some((project) =>
      project.workspaceId === workspace?.id && project.source === 'external' && project.role === 'approver',
    ),
  ))
  const showSetup = workspace && (firstRun ||
    (active > 0 && canInvite && directory.data && (!teamDone || !clientDone)))
  const inviteReady = canInvite && Boolean(directory.data)
  const workspaceLead = settingsLead ?? data?.workspaces.find((entry) => entry.id === workspace?.id)?.lead ?? null
  const events = (data?.projects ?? []).flatMap((project) => project.summary.activity.map((event) => ({
    ...event, projectId: project.id, project: project.name, workspace: workspace ? null : project.workspaceName, shared: project.summary.shared,
  }))).sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
  const actionsByProject = new Map<string, AttentionItem[]>()
  if (queues) {
    for (const task of [...queues.mine, ...queues.waiting, ...queues.missing]) {
      if (!task.projectId) continue
      const list = actionsByProject.get(task.projectId) ?? []
      list.push(task)
      actionsByProject.set(task.projectId, list)
    }
  }

  const projectsFailed = projects.isError && !projects.data
  const workspaceFailed = scoped && directory.isError && !directory.data
  const summaryFailed = !firstRun && (queueFailed || (scoped && projectsFailed))
  const projectsPending = !counts && !projectsFailed
  const queuePending = !firstRun && !queues && !queueFailed
  const summaryPending = !firstRun && !summaryFailed && (queuePending || (scoped && projectsPending))
  const activityPending = !data && !overviewFailed
  const workspacePending = scoped && !directory.data && !workspaceFailed
  const headerSkeleton = useOverviewSkeleton(scopePending && scoped && !workspace)
  const summarySkeleton = useOverviewSkeleton(summaryPending, summaryFailed)
  const queueSkeleton = useOverviewSkeleton(queuePending, queueFailed)
  const projectsSkeleton = useOverviewSkeleton(projectsPending, projectsFailed)
  const activitySkeleton = useOverviewSkeleton(activityPending, overviewFailed)
  const workspaceSkeleton = useOverviewSkeleton(workspacePending, workspaceFailed)
  const pending = scopePending || projectsPending || queuePending || activityPending || workspacePending
  const slow = useSlowOverview(pending)
  useMainLoading(pending || headerSkeleton || summarySkeleton || queueSkeleton || projectsSkeleton ||
    activitySkeleton || workspaceSkeleton ? 'Loading overview…' : '')
  const retryPending = () => {
    if (scopePending) return retryScope()
    if (projectsPending) retryProjects()
    if (activityPending) retryOverview()
    else if (queuePending) retryQueue()
    if (workspacePending) retryDirectory()
  }

  const summary = firstRun
    ? workspace ? 'A new workspace. Three steps and your first project is moving.' : 'No projects yet. Start one to get things moving.'
    : null
  const workspaceSummary = workspace && counts && groups ? (
    caughtUp ? (
      <p className="studio-caught-up">
        <CheckCircle2 size={20} aria-hidden="true" />
        You're all caught up in {workspace.name}.
      </p>
    ) : (
      <p className="studio-summary">
        {decisions > 0 && <strong>{decisions} {decisions === 1 ? 'decision needs' : 'decisions need'} you</strong>}
        {decisions > 0 && active > 0 && ' · '}
        {active > 0 && `${active} ${active === 1 ? 'project' : 'projects'} in progress`}
        {decisions === 0 && active === 0 && groups.length > 0 && "See what's next for this workspace."}
      </p>
    )
  ) : null
  const setup = showSetup && (
    <WorkspaceSetup
      newProject={newProject('New project')}
      projectDone={!firstRun}
      teamDone={teamDone}
      clientDone={clientDone}
      canInvite={inviteReady}
      onInvite={setInviting}
    />
  )

  return (
    <div className="org-home studio-overview">
      <header className="home-heading">
        <div>
          {scoped && headerSkeleton ? <Skeleton shimmer style={{ width: 420, height: 44 }} />
            : (!scoped || workspace) && <h1>{workspace ? workspace.name : <>{greeting(now.getHours())}, <em>{name}</em>.</>}</h1>}
          {summaryFailed ? <OverviewRetry section="summary" retry={queueFailed ? retryQueue : retryProjects} />
            : summarySkeleton ? <OverviewSummarySkeleton />
            : summaryPending ? <div className="overview-skeleton-summary" aria-hidden="true" />
            : summary ? <p className="studio-summary">{summary}</p>
            : scoped ? workspaceSummary
            : groups ? <StudioSummary groups={groups} /> : null}
        </div>
        {!firstRun && newProject(workspace ? 'New project in ' + workspace.name : 'New project')}
      </header>
      {slow && <OverviewRetry retry={retryPending} />}
      {creationError}
      {!firstRun && queueFailed ? <OverviewRetry section="what's next" retry={retryQueue} />
        : queueSkeleton ? <OverviewQueueSkeleton />
        : !firstRun && groups && groups.length > 0 && (
          <StudioQueue groups={groups} now={now} scoped={scoped} />
        )}
      <div className="studio-overview-lower">
        {projectsFailed ? <OverviewRetry section="projects" retry={retryProjects} />
          : projectsSkeleton ? <OverviewProjectsSkeleton scoped={scoped} />
          : firstRun ? setup ?? (
            <div className="home-card studio-first-run">
              {newProject('New project')}
              {canInvite && <Link className="home-button" to={`/people?org=${orgId}&invite=1`}>Invite people</Link>}
            </div>
          ) : orgId && counts ? (
            <div className="workspace-overview-main">
              <OverviewProjects
                key={workspace?.id ?? orgId}
                orgId={orgId}
                workspaceId={workspace?.id}
                query={projects}
                actionsByProject={actionsByProject}
                now={now}
              />
              {setup}
            </div>
          ) : <div />}
        {(scoped || !firstRun || events.length > 0 || activitySkeleton) && (
          <div className="workspace-overview-aside">
            {workspaceFailed ? <OverviewRetry section="workspace details" retry={retryDirectory} />
              : workspaceSkeleton ? <OverviewWorkspaceSkeleton />
              : workspace && directory.data && (
                <WorkspaceCard
                  workspace={workspace}
                  lead={workspaceLead}
                  members={members}
                  canManage={canInvite}
                  isAdmin={isAdmin}
                  onInvite={() => setInviting('people')}
                />
              )}
            {overviewFailed ? <OverviewRetry section="recent activity" retry={retryOverview} />
              : activitySkeleton ? <OverviewActivitySkeleton />
              : data && (!firstRun || events.length > 0) && <RecentActivity events={events} />}
          </div>
        )}
      </div>
      {workspace && inviting && directory.data && (
        <WorkspaceInvite workspace={workspace} data={directory.data} mode={inviting} onClose={() => setInviting(null)} />
      )}
    </div>
  )
}
