import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { DESIGN_DISCIPLINES, STARTING_BRIEFS } from './disciplines'
import { planningRpc } from '@/features/planning/queries'

export interface StudioDiscipline {
  id: string
  label: string
  description: string
}

export function studioDisciplines(profile?: DesignProfile) {
  const catalog: StudioDiscipline[] = [...DESIGN_DISCIPLINES, ...(profile?.customDisciplines ?? [])]
  const enabled = catalog.filter(({ id }) => profile?.disciplines.includes(id))
  const active = enabled.length ? enabled : [...STARTING_BRIEFS]
  const defaultId = active.find(({ id }) => id === profile?.defaultStartingBrief)?.id ?? active[0].id
  return { catalog, active, defaultId }
}

export interface DesignProfile {
  name: string
  disciplines: string[]
  customDisciplines?: StudioDiscipline[]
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
