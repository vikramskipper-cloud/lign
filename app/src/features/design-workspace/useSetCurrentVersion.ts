import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { qk } from '@/lib/queryKeys'
import { invalidateAssetsForProject } from '@/features/shared/invalidate'
import { humanizeError } from '@/features/shared/errors'

export function useSetCurrentVersion(assetId: string, projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (versionId: string) => {
      const { error } = await supabase.rpc('set_current_version', {
        p_design_asset_id: assetId,
        p_version_id: versionId,
      })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success('Default preview updated')
      qc.invalidateQueries({ queryKey: qk.asset(assetId) })
      invalidateAssetsForProject(qc, projectId)
    },
    onError: (err) => toast.error(humanizeError(err)),
  })
}
