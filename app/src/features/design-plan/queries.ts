import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import type { DesignPlan } from './model'

export function useDesignPlan(projectId: string | undefined, enabled = true) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['project-design-plan', projectId, user?.id],
    enabled: Boolean(user && projectId && enabled),
    refetchInterval: 15_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .rpc('get_project_design_plan', {
          p_project_id: projectId,
        })
        .abortSignal(signal)
      if (error) throw error
      return data as DesignPlan | null
    },
  })
}
