import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Plus } from 'lucide-react'
import { useNavigationContext } from '@/shell/navigationContext'
import type { WorkspaceRow } from '@/shell/queries'
import { useSession } from '@/auth/SessionProvider'
import { FullPageLoader } from '@/ui/full-page-loader'
import { usePortfolioProjects } from '@/features/projects/portfolio'
import { useOverviewHub } from './hub'
import { useHomeProfile, useManageableWorkspaces, useReviewAssignments } from './homeQueries'
import { homeQueues } from './homeModel'
import { StudioOverview } from './StudioOverview'
import './home.css'

const OrganizationNewProject = lazy(
  () => import('@/features/projects/OrganizationNewProject'),
)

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
  const { user } = useSession()
  const profile = useHomeProfile()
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
  const queues = overviewData && assignments.isSuccess
    ? homeQueues({ ...overviewData, projects: queueProjects }, assignments.data, true)
    : undefined
  const failedQueue = overview.isError ? overview : assignments.isError ? assignments : null
  const displayName = profile.data ?? user?.user_metadata?.display_name ?? user?.user_metadata?.full_name
  const name = (typeof displayName === 'string' ? displayName.trim().split(/\s+/)[0] : '') || 'there'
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
        isAdmin={isAdmin}
        name={name}
        now={now}
        queues={queues}
        retryQueue={failedQueue ? () => void failedQueue.refetch() : undefined}
        data={overviewData}
        projects={projects}
        newProject={newProject}
        canInvite={canCreate}
        creationError={creationError}
      />
      {creating && (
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
