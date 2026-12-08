import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'

export const stages = [
  ['new', 'New'], ['contacted', 'Contacted'], ['in_discussion', 'In Discussion'],
  ['proposal_sent', 'Proposal Sent'], ['converted', 'Converted'], ['lost', 'Lost'],
] as const

export type Stage = typeof stages[number][0]
export type ClientKind = 'individual' | 'business'
export type CrmTab = 'enquiries' | 'clients'

export interface Client {
  id: string
  workspace_id: string
  kind: ClientKind
  name: string
  contact_name: string | null
  email: string | null
  phone: string | null
  notes: string
  updated_at: string
}

export interface Enquiry {
  id: string
  workspace_id: string
  status: Stage
  name: string
  company: string | null
  email: string | null
  phone: string | null
  requirements: string
  budget: string | null
  timeline: string | null
  source: string
  notes: string
  follow_up_on: string | null
  assigned_member_id: string | null
  assignee_name?: string | null
  client_id: string | null
  project_id: string | null
  updated_at: string
}

export async function crmRpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw error
  return data as T
}

export function crmError(error: unknown, fallback: string) {
  if (!error || typeof error !== 'object' || !('code' in error)) return fallback
  if (error.code === '42501') return 'You don’t have access to make this change.'
  if (error.code === 'PT409') return 'This record changed. Close and reopen it before trying again.'
  if ((error.code === '22023' || error.code === '23514') && 'message' in error && typeof error.message === 'string' && !error.message.includes('constraint')) return error.message
  return fallback
}

export function useCrmList(org: string, tab: CrmTab, filters: {
  workspace: string; search: string; status: string; assignee: string; due: string | null; page: number
}) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['crm', user?.id, org, tab, filters],
    enabled: Boolean(user && org),
    queryFn: () => crmRpc<{ rows: (Enquiry | Client)[]; total: number }>('crm_list', {
      p_org: org, p_workspace: filters.workspace || null, p_tab: tab, p_search: filters.search,
      p_status: filters.status, p_assignee: filters.assignee, p_due: filters.due, p_page: filters.page,
    }),
  })
}

export function useClientOptions(workspace: string | undefined, studioWide: boolean, search: string, enabled: boolean, selected: string | null) {
  const { user } = useSession()
  // Database policies still limit these rows to the client's home workspace.
  return useQuery({
    queryKey: ['crm', user?.id, 'client-options', workspace, studioWide, search, selected],
    enabled: Boolean(user && workspace && enabled),
    queryFn: () => crmRpc<Pick<Client, 'id' | 'name' | 'email' | 'workspace_id'>[]>('crm_client_options', {
      p_workspace: workspace, p_studio_wide: studioWide, p_search: search, p_selected: selected,
    }),
  })
}
