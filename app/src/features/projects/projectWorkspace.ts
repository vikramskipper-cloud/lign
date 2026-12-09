import { useMyOrganizations } from '@/shell/orgQueries'
import type { WorkspaceRow } from '@/shell/queries'
import { readLastWorkspace } from '@/shell/WorkspaceSwitcher'

export function useProjectWorkspace(orgId: string, options: WorkspaceRow[], preferred?: string | null) {
  const org = useMyOrganizations().data?.find(({ id }) => id === orgId)
  const allowed = options.filter(({ organization_id, status }) => organization_id === orgId && status === 'active')
  const selected = [preferred, org?.defaultWorkspaceId, readLastWorkspace()]
    .find((id) => id && allowed.some((workspace) => workspace.id === id))
  return selected ?? allowed.sort((a, b) =>
    (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id),
  )[0]?.id
}
