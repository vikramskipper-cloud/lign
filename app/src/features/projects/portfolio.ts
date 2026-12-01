import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import type { HubProject } from '@/features/oversight/hub'
export const projectStatuses = [
  { id: 'active', label: 'Active', empty: 'No active projects.' },
  { id: 'on_hold', label: 'On hold', empty: 'No projects on hold.' },
  { id: 'completed', label: 'Completed', empty: 'No completed projects yet.' },
  {
    id: 'all',
    label: 'All',
    empty: 'No projects yet. Start one with New project.',
  },
] as const
export type ProjectStatusFilter = (typeof projectStatuses)[number]['id']
export function matchesProjectStatus(
  p: HubProject,
  status: ProjectStatusFilter,
) {
  return (
    status === 'all' ||
    (status === 'active' && ['active', 'draft'].includes(p.status)) ||
    (status === 'on_hold' && p.status === 'on_hold') ||
    (status === 'completed' && p.status === 'closed')
  )
}
export function projectInitials(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0])
      .join('')
      .toUpperCase() || '?'
  )
}
export function useProjectTeams(projectIds: string[]) {
  const { user } = useSession(),
    ids = [...projectIds].sort()
  return useQuery({
    queryKey: ['portfolio-teams', user?.id, ids],
    enabled: Boolean(user),
    queryFn: async () => {
      type Raw = {
        id: string
        project_id: string
        workspace_member: {
          user_id: string
          profile: { display_name: string } | null
        } | null
        stakeholder: {
          user_id: string | null
          display_name: string | null
          email: string
        } | null
      }
      const result: Record<string, { id: string; name: string }[]> = {}
      for (let i = 0; i < ids.length; i += 75) {
        for (let start = 0; ; start += 1000) {
          const { data, error } = await supabase
            .from('project_participants')
            .select(
              'id,project_id,workspace_member:workspace_members!project_participants_workspace_member_fk(user_id,profile:profiles!workspace_members_user_id_fkey(display_name)),stakeholder:stakeholders!project_participants_stakeholder_fk(user_id,display_name)',
            )
            .in('project_id', ids.slice(i, i + 75))
            .eq('status', 'active')
            .order('id')
            .range(start, start + 999)
          if (error) throw error
          for (const r of data as unknown as Raw[]) {
            const id =
                r.workspace_member?.user_id ?? r.stakeholder?.user_id ?? r.id,
              name =
                r.workspace_member?.profile?.display_name ??
                r.stakeholder?.display_name ??
                'Team member'
            const rows = (result[r.project_id] ??= [])
            if (!rows.some((p) => p.id === id)) rows.push({ id, name })
          }
          if (data.length < 1000) break
        }
      }
      return result
    },
  })
}
