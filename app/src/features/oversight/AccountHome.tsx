import { Navigate } from 'react-router'
import { useMyOrganizations } from '@/shell/orgQueries'
import { useActiveWorkspaceId } from '@/shell/useActiveWorkspace'
import { useWorkspaces } from '@/shell/queries'
import { useWorkspaceAccess } from '@/lib/capabilities'
import { LoadingPage } from '@/ui/loading-page'

/** Owners land on studio oversight; workspace leads land on their workspace. */
export function AccountHome() {
  const { workspaceId } = useActiveWorkspaceId()
  const workspaces = useWorkspaces()
  const orgs = useMyOrganizations()
  const access = useWorkspaceAccess(workspaceId)
  if (workspaces.isLoading || orgs.isLoading || access.isLoading) return <LoadingPage label="Loading your workspace" />
  if (orgs.isError && !orgs.data?.length) return (
    <div className="management-page" role="alert">
      <p>Could not check studio access.</p>
      <button type="button" className="management-button" onClick={() => void orgs.refetch()}>Retry</button>
    </div>
  )
  const currentOrg = workspaces.data?.find((w) => w.id === workspaceId)?.organization_id
  const adminOrgs = (orgs.data ?? []).filter((o) => o.role === 'owner' || o.role === 'admin')
  const org = adminOrgs.find((o) => o.id === currentOrg) ?? adminOrgs[0]
  if (org) return <Navigate to={`/org/${org.id}/overview`} replace />
  if (workspaceId && access.data?.['workspace.manage']) return <Navigate to={`/workspace/${workspaceId}/overview`} replace />
  const memberStudio = orgs.data?.find((studio) => studio.id === currentOrg) ?? orgs.data?.[0]
  if (!memberStudio) return <Navigate to="/shared-projects" replace />
  return <Navigate to={`/overview?org=${memberStudio.id}`} replace />
}
