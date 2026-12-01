import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import type { WorkspaceRow } from '@/shell/queries'
export function useProjectUpdates(orgId?: string) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['home-project-updates', user?.id, orgId],
    enabled: Boolean(user && orgId),
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('projects')
        .select('id,updated_at,workspace:workspaces!inner(organization_id)')
        .eq('workspace.organization_id', orgId!)
        .eq('workspace.status', 'active')
        .is('archived_at', null)
        .neq('status', 'archived')
        .order('updated_at', { ascending: false })
      if (error) throw error
      return data as { id: string; updated_at: string }[]
    },
  })
}
export function useManageableWorkspaces(
  orgId: string | undefined,
  workspaces: WorkspaceRow[],
) {
  const { user } = useSession()
  const ids = workspaces
    .filter((w) => w.organization_id === orgId && w.status === 'active')
    .map((w) => w.id)
    .sort()
  return useQuery({
    queryKey: ['project-create-workspaces', user?.id, orgId, ids],
    enabled: Boolean(user && orgId),
    queryFn: async () => {
      const checks = await Promise.all(
        ids.map(async (id) => {
          const { data, error } = await supabase.rpc('lign_has_capability', {
            p_project_id: null,
            p_workspace_id: id,
            p_capability_key: 'workspace.manage',
          })
          if (error) throw error
          return data ? id : null
        }),
      )
      return checks.filter((id): id is string => Boolean(id))
    },
  })
}
export function useHomeProfile() {
  const { user } = useSession()
  return useQuery({
    queryKey: ['home-profile', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('display_name')
        .eq('id', user!.id)
        .maybeSingle()
      if (error) throw error
      return data?.display_name as string | null
    },
  })
}
export function useReviewAssignments(
  orgId: string | undefined,
  reviewIds: string[],
) {
  const { user } = useSession()
  const ids = [...reviewIds].sort()
  return useQuery({
    queryKey: ['home-review-assignments', user?.id, orgId, ids],
    enabled: Boolean(user && orgId),
    refetchInterval: 30_000,
    queryFn: async () => {
      if (!ids.length) return [] as string[]
      const chunks = Array.from(
        { length: Math.ceil(ids.length / 100) },
        (_, i) => ids.slice(i * 100, i * 100 + 100),
      )
      const rows = await Promise.all(
        chunks.map(async (group) => {
          const assigned: string[] = []
          for (let offset = 0; ; offset += 1000) {
            const { data, error } = await supabase
              .from('review_participants')
              .select('review_id')
              .in('review_id', group)
              .is('removed_at', null)
              .order('id')
              .range(offset, offset + 999)
            if (error) throw error
            assigned.push(...data.map((r) => r.review_id as string))
            if (data.length < 1000) return assigned
          }
        }),
      )
      return rows.flat()
    },
  })
}
