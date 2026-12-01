import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { planningRpc } from '@/features/planning/queries'
export interface SettingsWorkspace {
  id: string
  name: string
  createdAt: string
  updatedAt: string
  leadUserId: string | null
  lead: string | null
  projects: number
  members: number
}
export interface WorkspaceDirectory {
  defaultWorkspaceId: string | null
  workspaces: SettingsWorkspace[]
}
export function useWorkspaceSettings(orgId?: string, enabled = true) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['workspace-settings-directory', user?.id, orgId],
    enabled: enabled && Boolean(user && orgId),
    refetchInterval: 30_000,
    queryFn: () =>
      planningRpc<WorkspaceDirectory>('get_workspace_settings_directory', {
        p_organization_id: orgId,
      }),
  })
}
export function useRefreshWorkspaceSettings() {
  const qc = useQueryClient()
  return () =>
    Promise.all(
      [
        'workspace-settings-directory',
        'workspaces',
        'workspace',
        'access-directory',
        'overview-hub',
        'home-project-updates',
        'project-create-workspaces',
        'org-members',
        'access-check',
        'organizations',
      ].map((k) => qc.invalidateQueries({ queryKey: [k] })),
    )
}
