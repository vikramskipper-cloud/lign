import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { planningRpc } from '@/features/planning/queries'

export interface DesignProfile {
  name: string
  disciplines: string[]
  configured: boolean
  version: number
  canManage: boolean
  defaultStartingBrief: string | null
}

export function useOrganizationDesignProfile(orgId: string | undefined) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['organization-design-profile', user?.id, orgId],
    enabled: Boolean(user && orgId),
    queryFn: () => planningRpc<DesignProfile>('get_organization_design_profile', { p_organization_id: orgId }),
  })
}
