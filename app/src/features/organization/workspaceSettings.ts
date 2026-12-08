import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { planningRpc } from '@/features/planning/queries'
import { supabase } from '@/lib/supabase'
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

export interface WorkspaceDirectoryPerson {
  id: string
  name: string
  avatarUrl: string | null
}

export function useWorkspaceDirectoryMembers(workspaceIds: string[]) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['workspace-settings-members', user?.id, workspaceIds],
    enabled: Boolean(user) && workspaceIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('workspace_members')
        .select('workspace_id, user_id, profile:profiles!workspace_members_user_id_fkey(display_name, avatar_url)')
        .in('workspace_id', workspaceIds)
        .eq('status', 'active')
      if (error) throw error

      type Row = {
        workspace_id: string
        user_id: string
        profile: { display_name: string; avatar_url: string | null } | null
      }
      const byWorkspace = new Map<string, WorkspaceDirectoryPerson[]>()
      for (const { workspace_id, user_id, profile } of data as unknown as Row[]) {
        if (!profile) continue
        const people = byWorkspace.get(workspace_id) ?? []
        people.push({ id: user_id, name: profile.display_name, avatarUrl: profile.avatar_url })
        byWorkspace.set(workspace_id, people)
      }
      for (const people of byWorkspace.values()) {
        people.sort((a, b) => a.name.localeCompare(b.name))
      }
      return byWorkspace
    },
  })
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
        'workspace-settings-members',
        'workspaces',
        'workspace',
        'access-directory',
        'overview-hub',
        'project-portfolio',
        'project-create-workspaces',
        'org-members',
        'access-check',
        'organizations',
      ].map((k) => qc.invalidateQueries({ queryKey: [k] })),
    )
}
