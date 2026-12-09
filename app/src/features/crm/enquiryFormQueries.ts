import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { crmRpc, type ClientKind } from './queries'

export const enquirySources = [
  ['call', 'Call'], ['email', 'Email'], ['referral', 'Referral'], ['walk_in', 'Walk-in'], ['website', 'Website'], ['other', 'Other'],
] as const
export type EnquirySource = typeof enquirySources[number][0]
export const enquirySourceLabels: Record<string, string> = {
  ...Object.fromEntries(enquirySources), form: 'Website form', manual: 'Manual',
}

export type EnquiryClient = { id: string; name: string; kind: ClientKind; contactCount: number }
export type EnquiryContact = {
  id: string; name: string; email: string | null; clientId: string; clientName: string; clientKind: ClientKind
}
export function useEnquiryPeople(org: string, search: string, clientId?: string, enabled = true) {
  const { user } = useSession()
  return useQuery({
    enabled: Boolean(user && org && enabled),
    queryKey: ['crm', org, user?.id, 'enquiry-people', search, clientId],
    queryFn: () => crmRpc<{ clients: EnquiryClient[]; contacts: EnquiryContact[] }>('crm_enquiry_people', { p_org: org, p_search: search, p_client: clientId ?? null }),
  })
}

export function useEnquiryAssignees(org: string) {
  const { user } = useSession()
  return useQuery({
    enabled: Boolean(user && org),
    queryKey: ['crm', org, user?.id, 'enquiry-assignees'],
    queryFn: () => crmRpc<{ id: string; name: string }[]>('crm_enquiry_assignees', { p_org: org }),
  })
}
