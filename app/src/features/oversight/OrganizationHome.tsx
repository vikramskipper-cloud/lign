import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { Plus } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { qk } from '@/lib/queryKeys'
import { useNavigationContext } from '@/shell/navigationContext'
import type { WorkspaceRow } from '@/shell/queries'
import { useProfileName } from '@/auth/useProfileName'
import { usePortfolioProjects } from '@/features/projects/portfolio'
import { useOverviewHub } from './hub'
import { useManageableWorkspaces, useReviewAssignments } from './homeQueries'
import { homeQueues } from './homeModel'
import { StudioOverview } from './StudioOverview'
import { OverviewRetry, useRetryOverviewQuery } from './OverviewLoading'
import './home.css'

const OrganizationNewProject = lazy(
  () => import('@/features/projects/OrganizationNewProject'),
)

export default function OrganizationHome() {
  const context = useNavigationContext()
  const [params] = useSearchParams()
  const { org_id } = useParams()
  const { user } = useSession()
  const queryClient = useQueryClient()
  const orgId = context.organizationId
  const scope = params.get('workspace') ?? params.get('ws')
  const workspace = context.workspaces.find(
    (w) => w.id === scope && w.status === 'active' && w.organization_id === orgId,
  )
  const retryScope = () => {
    void Promise.all([
      queryClient.cancelQueries({ queryKey: ['organizations', user?.id ?? 'anon'], exact: true }),
      queryClient.cancelQueries({ queryKey: qk.workspaces(), exact: true }),
    ]).then(() => context.refresh())
  }
  if (!context.isLoading && context.isError && (!orgId || (scope && !workspace))) {
    return <div className="org-home"><OverviewRetry section="overview" retry={retryScope} /></div>
  }
  if (!context.isLoading && !orgId) return <p className="org-home">No studio selected.</p>
  if (!context.isLoading && scope && !workspace) {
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
      key={(org_id ?? params.get('org') ?? '') + ':' + (scope ?? '')}
      orgId={context.isLoading ? undefined : orgId}
      scopePending={context.isLoading}
      retryScope={retryScope}
      scoped={Boolean(scope)}
      workspace={workspace}
      workspaces={workspace ? [workspace] : context.workspaces}
      isAdmin={context.isAdmin}
    />
  )
}

function Home({
  orgId,
  scopePending,
  retryScope,
  scoped,
  workspace,
  workspaces,
  isAdmin,
}: {
  orgId?: string
  scopePending: boolean
  retryScope: () => void
  scoped: boolean
  workspace?: WorkspaceRow
  workspaces: WorkspaceRow[]
  isAdmin: boolean
}) {
  const profileName = useProfileName()
  const overview = useOverviewHub(orgId, workspace?.id, !isAdmin)
  const projects = usePortfolioProjects(orgId, workspace?.id ?? '', 'active', '', 1)
  const manageable = useManageableWorkspaces(orgId, workspaces)
  const [now, setNow] = useState(() => new Date())
  const [creating, setCreating] = useState(false)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const overviewData = overview.data
  const queueProjects = overviewData?.projects.filter((project) => project.status !== 'closed') ?? []
  const reviewIds = queueProjects.flatMap((project) =>
    project.summary.actions.filter((action) => action.kind === 'review').map((action) =>
      action.id.replace(/^review-/, ''),
    ),
  )
  const assignments = useReviewAssignments(orgId, reviewIds)
  const assignmentData = assignments.data
  const resolvedQueues = useMemo(() => {
    if (!overviewData || !assignmentData) return
    const projects = overviewData.projects.filter((project) => project.status !== 'closed')
    return homeQueues({ ...overviewData, projects }, assignmentData, true)
  }, [overviewData, assignmentData])
  // Changed review IDs can start a new assignment query during a background refresh.
  const [lastQueue, setLastQueue] = useState<{ orgId: string; queues: ReturnType<typeof homeQueues> }>()
  useEffect(() => {
    if (orgId && resolvedQueues) setLastQueue({ orgId, queues: resolvedQueues })
  }, [orgId, resolvedQueues])
  const queues = resolvedQueues ?? (lastQueue?.orgId === orgId ? lastQueue?.queues : undefined)
  const overviewFailed = overview.isError && !overviewData
  const queueFailed = overviewFailed || (!queues && assignments.isError)
  const retry = useRetryOverviewQuery()
  const retryOverview = () => retry('overview-hub', [orgId, workspace?.id, !isAdmin], overview.refetch)
  const retryAssignments = () => retry('home-review-assignments', [orgId, [...reviewIds].sort()], assignments.refetch)
  const retryProjects = () => retry('project-portfolio', [orgId, workspace?.id ?? '', 'active', '', 1], projects.refetch)
  const name = profileName?.split(/\s+/)[0] || 'there'
  const available = workspaces.filter((w) => manageable.data?.includes(w.id))
  const canCreate = isAdmin || available.length > 0
  const newProject = (label: string, primary = true) => canCreate ? (
    <button
      className={'home-button' + (primary ? ' home-primary' : '')}
      disabled={manageable.isLoading || manageable.isError}
      onClick={() => setCreating(true)}
    >
      <Plus size={17} aria-hidden="true" />
      {label}
    </button>
  ) : null
  const creationError = manageable.isError && (
    <p role="alert">
      Could not check project creation access.{' '}
      <button className="auth-link" onClick={() => void manageable.refetch()}>
        Retry
      </button>
    </p>
  )
  return (
    <>
      <StudioOverview
        orgId={orgId}
        workspace={workspace}
        scoped={scoped}
        scopePending={scopePending}
        isAdmin={isAdmin}
        name={name}
        now={now}
        queues={queues}
        queueFailed={queueFailed}
        overviewFailed={overviewFailed}
        retryOverview={retryOverview}
        retryQueue={overviewData ? retryAssignments : retryOverview}
        retryProjects={retryProjects}
        retryScope={retryScope}
        data={overviewData}
        projects={projects}
        newProject={newProject}
        canInvite={canCreate}
        creationError={creationError}
      />
      {creating && orgId && (
        <Suspense fallback={<p role="status">Loading project form…</p>}>
          <OrganizationNewProject
            orgId={orgId}
            workspaces={available}
            open={creating}
            onOpenChange={setCreating}
          />
        </Suspense>
      )}
    </>
  )
}
