import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { crmRpc } from './queries'

export type DiscoveryPresetKind = 'service' | 'template'

export interface DiscoveryPresetTerms {
  kind: DiscoveryPresetKind
  name: string
  title: string | null
  work: string
  deliverable: string
  timing: string
  next_step: string | null
  fee: string
  currency: string
  complimentary: boolean
}

export interface DiscoveryPreset extends DiscoveryPresetTerms {
  id: string
  version: number
  archived_at: string | null
}

export interface DiscoveryPresetDirectory {
  currencies: Record<string, number>
  studio_currency: string
  default_currency: string | null
  presets: DiscoveryPreset[]
}

export function useDiscoveryPresets(org: string | undefined, includeArchived = false) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['crm', 'discovery-presets', org, user?.id, includeArchived],
    enabled: Boolean(user && org),
    queryFn: () => crmRpc<DiscoveryPresetDirectory>('crm_list_discovery_presets', {
      p_org: org, p_include_archived: includeArchived,
    }),
  })
}
