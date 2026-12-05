import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'

export function useApprovedDrawingVersions(workspaceId: string, projectId: string, assetId: string, enabled: boolean) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['approved-drawing-versions', workspaceId, projectId, assetId, user?.id],
    enabled: Boolean(user && enabled),
    refetchInterval: 15_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('list_client_approved_design_versions', {
        p_asset_id: assetId,
      }).abortSignal(signal)
      if (error) throw error
      return new Set((data as { version_id: string }[]).map(({ version_id }) => version_id))
    },
  }).data
}
