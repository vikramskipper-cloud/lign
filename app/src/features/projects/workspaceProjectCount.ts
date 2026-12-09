import { supabase } from '@/lib/supabase'

export function workspaceProjectCount(userId: string | undefined, orgId: string | undefined, workspaceId: string, enabled: boolean) {
  return {
    queryKey: ['project-portfolio', userId, orgId, 'workspace-count', workspaceId],
    enabled: Boolean(userId) && enabled,
    staleTime: 30_000,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const { count, error } = await supabase
        .from('project_directory')
        .select('id', { count: 'exact', head: true })
        .eq('workspace_id', workspaceId)
        .is('archived_at', null)
        .neq('status', 'archived')
        .abortSignal(signal)
      if (error) throw error
      return count
    },
  }
}
