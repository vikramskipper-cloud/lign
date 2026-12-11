import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'

export const stages = [
  ['new', 'New'], ['contacted', 'Contacted'], ['scoping', 'Scoping'],
  ['proposal_sent', 'Proposal sent'], ['won', 'Won'], ['lost', 'Lost'],
] as const

export type Stage = typeof stages[number][0]
export type ClientKind = 'individual' | 'company'
export type CrmTab = 'enquiries' | 'clients'

export interface Client {
  id: string
  workspace_id: string | null
  organization_id: string
  website: string | null
  address?: string | null
  industry?: string | null
  relationship_lead_id?: string | null
  client_since?: string | null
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
  workspace_id: string | null
  organization_id: string
  title: string
  lost_reason: string | null
  estimated_value: number | null
  currency: string | null
  created_at: string
  converted_by: string | null
  converted_at: string | null
  proposal_managed: boolean
  closed_at: string | null
  created_by: string | null
  status: Stage
  stage_review_reason?: string | null
  name: string
  company: string | null
  email: string | null
  phone: string | null
  requirements: string
  budget: string | null
  timeline: string | null
  source: string
  intake_channel?: string | null
  intake_project_type?: string | null
  intake_location?: string | null
  notes: string
  follow_up_on: string | null
  follow_up_set_by_touchpoint_id?: number | null
  last_follow_up_at?: string | null
  last_contact_outcome?: string | null
  next_follow_up_action?: string | null
  assigned_member_id: string | null
  assigned_user_id?: string | null
  contact_id?: string | null
  project_type?: string | null
  assignee_name?: string | null
  client_id: string | null
  project_id: string | null
  project_workspace_id: string | null
  updated_at: string
  junked_at?: string | null
  junk_reason?: string | null
}

export async function crmRpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw error
  return data as T
}

export function crmError(error: unknown, fallback: string) {
  if (!error || typeof error !== 'object' || !('code' in error)) return fallback
  if (error.code === '42501') return 'You don’t have access to make this change.'
  if (error.code === 'PT409' && 'details' in error && error.details === 'client_name' && 'message' in error) return String(error.message)
  if (error.code === 'PT409') return 'This record changed. Close and reopen it before trying again.'
  if ((error.code === '22023' || error.code === '23514') && 'message' in error && typeof error.message === 'string' && !error.message.includes('constraint')) return error.message
  return fallback
}

export type CrmFilters = {
  workspace: string; search: string; status: string; assignee: string; due: string | null; page: number; sources?: string[]; enabled?: boolean
}
export const emptyCrmFilters: CrmFilters = { workspace: '', search: '', status: '', assignee: '', due: null, page: 0 }

export type EnquiryValue = { currency: string | null; amount: number }

export function fetchCrmList(org: string, tab: CrmTab, filters: CrmFilters) {
  return crmRpc<{ rows: (Enquiry | Client)[]; total: number; values?: EnquiryValue[] }>(filters.sources?.length ? 'crm_list_filtered' : 'crm_list', {
    p_org: org, p_workspace: filters.workspace || null, p_tab: tab, p_search: filters.search,
    p_status: filters.status, p_assignee: filters.assignee, p_due: filters.due, p_page: filters.page,
    ...(filters.sources?.length ? { p_sources: filters.sources } : {}),
  })
}

export function useCrmList(org: string, tab: CrmTab, filters: CrmFilters) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['crm', user?.id, org, tab, filters],
    enabled: Boolean(user && org && filters.enabled !== false),
    queryFn: () => fetchCrmList(org, tab, filters),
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

export function useProjectClient(projectId: string | undefined) {
  return useQuery({
    queryKey: ['crm', 'project-client', projectId],
    enabled: Boolean(projectId),
    queryFn: async () => (await crmRpc<{ id: string; name: string; organization_id: string }[]>('crm_project_client', { p_project: projectId }))[0] ?? null,
  })
}

export function useConvertedEnquiry(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['crm', 'converted-enquiry', projectId],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from('crm_enquiries').select('id,name,company,organization_id').eq('project_id', projectId).maybeSingle()
      if (error) throw error
      return data
    },
  })
}

export type EnquiryProjectSummary = { name: string; hasProposal: boolean }

export function useEnquiryProjectSummaries(org: string, projectIds: string[]) {
  const { user } = useSession()
  const ids = [...new Set(projectIds)].sort()
  return useQuery({
    queryKey: ['crm', user?.id, org, 'enquiry-project-summaries', ids],
    enabled: Boolean(user && ids.length),
    queryFn: async () => {
      const { data, error } = await supabase.from('projects')
        .select('id,name,project_proposals(project_id)').in('id', ids)
      if (error) throw error
      return new Map<string, EnquiryProjectSummary>(data.map(({ id, name, project_proposals }) => [
        id, { name, hasProposal: Array.isArray(project_proposals) ? project_proposals.length > 0 : Boolean(project_proposals) },
      ]))
    },
  })
}
