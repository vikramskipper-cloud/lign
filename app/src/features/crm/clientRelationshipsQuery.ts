import { useQuery } from '@tanstack/react-query'
import type { ProjectRole } from '@/features/access/queries'
import type { ClientProject } from './clientList'
import { crmRpc, type Client, type Stage } from './queries'

export type ClientContact = {
  id: string
  name: string
  email: string | null
  phone: string | null
  title: string | null
  is_primary: boolean
  last_active_at: string | null
  invite_status: "not_invited" | "invited" | "joined"
  needs_review: boolean
  projects: { id: string; name: string; role: ProjectRole | "delivery" }[]
}
type Relationships = {
  projects: ClientProject[]
  enquiries: { id: string; name: string; status: Stage }[]
  contacts: ClientContact[]
}

export function useClientRelationships(client: Pick<Client, 'id' | 'organization_id'>, enabled = true) {
  return useQuery({
    enabled: enabled && Boolean(client.id),
    queryKey: ['crm', client.organization_id, 'relationships', client.id],
    queryFn: () => crmRpc<Relationships>('crm_client_details', { p_client: client.id }),
  })
}

export const clientIndustries = [
  'Café/Restaurant', 'Clinic/Healthcare', 'Retail', 'Office/Workplace', 'Hospitality', 'Residential', 'Other',
] as const

export function useClientProfile(client?: Pick<Client, 'id' | 'organization_id'>) {
  return useQuery({
    enabled: Boolean(client?.id),
    queryKey: ['crm', client?.organization_id, 'client-profile', client?.id],
    queryFn: () => crmRpc<{ clientSince: string; leadName: string | null; members: { id: string; name: string }[] }>(
      'crm_client_profile', { p_client: client?.id },
    ),
  })
}
