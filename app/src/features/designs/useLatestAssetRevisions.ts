import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import type { AssetVersionRow } from '@/features/design-workspace/queries'

type Revision = Pick<AssetVersionRow, 'id' | 'sequence' | 'status'>

export function useLatestAssetRevisions(projectId: string, assetIds: string[]) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['latest-asset-revisions', projectId, user?.id, [...assetIds].sort()],
    enabled: Boolean(user && assetIds.length),
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .from('design_assets')
        .select('id, revisions:asset_versions!asset_versions_design_asset_fk(id, sequence, status)')
        .in('id', assetIds)
        .order('sequence', { ascending: false, referencedTable: 'revisions' })
        .limit(1, { referencedTable: 'revisions' })
        .abortSignal(signal)
      if (error) throw error
      const rows = data as { id: string; revisions: Revision[] }[]
      return new Map(rows.flatMap((row) => row.revisions.map((revision) => [row.id, revision] as const)))
    },
  }).data
}
