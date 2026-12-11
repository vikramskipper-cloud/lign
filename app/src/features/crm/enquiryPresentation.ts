import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { defaultRegional, useStudioPreferences } from '@/features/organization/preferences'
import { useSession } from '@/auth/SessionProvider'
import { crmRpc, stages, emptyCrmFilters, fetchCrmList, type Enquiry, type EnquiryValue, type Stage } from './queries'

export function enquiryName(enquiry: Pick<Enquiry, 'company' | 'name'>) {
  return enquiry.company?.trim() || enquiry.name.trim() || 'Enquiry'
}

export function enquiryContext(enquiry: Enquiry, discipline = enquiry.intake_project_type) {
  return enquiry.intake_location?.trim() || discipline?.trim() || undefined
}

export function suggestEnquiryProjectName(enquiry: Enquiry, discipline?: string) {
  const location = enquiry.intake_location?.trim()
  if (location && /[,0-9]/.test(location)) {
    const site = location.split(',')[0].trim()
    if (site) return [site, discipline].filter(Boolean).join(' · ').slice(0, 120).trimEnd()
  }
  const needs = enquiry.requirements?.trim()
  if (needs && needs.length <= 72 && !/[\r\n]/.test(needs) && needs.split(/\s+/).length >= 4) return needs
  return ''
}

export function useFollowUps(org: string | undefined, day: string, workspace = '') {
  const { user } = useSession()
  return useQuery({
    queryKey: ['crm', user?.id, org, 'follow-up-count', day, workspace],
    enabled: Boolean(org && user),
    queryFn: async () => {
      const due = supabase.from('crm_enquiries').select('id', { head: true, count: 'exact' })
        .eq('organization_id', org!).in('status', openStages).lte('follow_up_on', day)
      const { count, error } = await (workspace ? due.eq('workspace_id', workspace) : due)
      if (error) throw error
      return count ?? 0
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
  })
}

export function useOpenEnquirySummary(org: string, workspace: string) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['crm', user?.id, org, 'open-summary', workspace],
    enabled: Boolean(user && org),
    queryFn: async () => {
      const pages = await Promise.all(openStages.map((status) =>
        fetchCrmList(org, 'enquiries', { ...emptyCrmFilters, workspace, status })))
      const values = new Map<string | null, number>()
      for (const page of pages) {
        for (const { currency, amount } of page.values ?? []) {
          values.set(currency, (values.get(currency) ?? 0) + Number(amount))
        }
      }
      return {
        open: pages.reduce((sum, page) => sum + page.total, 0),
        pipeline: Array.from(values, ([currency, amount]) => amount > 0 ? formatEnquiryListValue(amount, currency) : null)
          .filter(Boolean).join(' / '),
        counts: Object.fromEntries(openStages.map((status, index) => [status, pages[index].total])) as Partial<Record<Stage, number>>,
      }
    },
  })
}

export function useClosedEnquirySummary(org: string, workspace: string, enabled: boolean) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['crm', user?.id, org, 'closed-summary', workspace],
    enabled: Boolean(user && org && enabled),
    queryFn: async () => {
      const [won, lost] = await Promise.all((['won', 'lost'] as const).map((status) =>
        fetchCrmList(org, 'enquiries', { ...emptyCrmFilters, workspace, status })))
      return { won: won.total, wonValue: won.values?.filter(({ amount }) => Number(amount) > 0).map(formatCompactEnquiryValue).join(' / '), lost: lost.total }
    },
  })
}

export function saveEnquiryChanges(enquiry: Enquiry, changes: Record<string, unknown>, workspace = enquiry.workspace_id) {
  return crmRpc<string>('crm_save_enquiry', {
    p_workspace: workspace, p_id: enquiry.id, p_expected: enquiry.updated_at, p_data: { ...enquiry, ...(Object.hasOwn(changes, 'assigned_user_id') ? { assigned_member_id: null } : {}), ...changes },
  })
}

export const openStages = stages.map(([stage]) => stage).filter((stage) => stage !== 'won' && stage !== 'lost')

export function stageFollowsProject(enquiry: Enquiry) {
  return Boolean(enquiry.proposal_managed && enquiry.project_id && isOpen(enquiry.status))
}
export function enquiryProjectDestination(enquiry: Enquiry, hasProposal = false) {
  if (!enquiry.project_id || !enquiry.project_workspace_id) return null
  const linked = stageFollowsProject(enquiry)
  const step = !linked ? 'overview'
    : enquiry.status === 'proposal_sent' || hasProposal ? 'proposal' : 'brief'
  const label = step === 'proposal' ? 'Open proposal' : step === 'brief' ? 'Open brief' : 'Open project'
  return {
    step, label,
    path: `/workspace/${enquiry.project_workspace_id}/project/${enquiry.project_id}/${step}`,
  }
}

export const enquiryStageActionLabels = {
  contact: 'Log contact', brief: 'Start brief', lost: 'Add lost reason', won: 'Record as won', correct: 'Correct stage',
}

export function enquiryStageAction(enquiry: Enquiry, target: Stage, canStartBrief: boolean): keyof typeof enquiryStageActionLabels | undefined {
  if (!isOpen(enquiry.status)) return
  if (target === 'lost' && (stageFollowsProject(enquiry) || !enquiry.converted_at && !enquiry.project_id)) return 'lost'
  if (enquiry.converted_at || enquiry.project_id) return
  if (target === 'scoping' && canStartBrief && (target !== enquiry.status || enquiry.stage_review_reason)) return 'brief'
  if (target === enquiry.status) return
  if (target === 'contacted' && (enquiry.status === 'new' || enquiry.stage_review_reason)) return 'contact'
  if (target === 'new' && (enquiry.status === 'contacted' || enquiry.stage_review_reason)) return 'correct'
  if (target === 'won') return 'won'
}
export function studioToday(timeZone: string, date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date)
  return ['year', 'month', 'day'].map((part) => parts.find(({ type }) => type === part)?.value).join('-')
}

export function followUpDate(today: string, days: number) {
  const date = new Date(today + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export function useEnquiryToday(org?: string) {
  const preferences = useStudioPreferences(org)
  const timeZone = preferences.data?.regional.timeZone ?? defaultRegional.timeZone
  const [, setMinute] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setMinute((minute) => minute + 1), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  return studioToday(timeZone)
}

export function followUpStatus(date: string | null, today: string) {
  return !date ? 'none' : date < today ? 'overdue' : date === today ? 'due_today' : 'upcoming'
}

export function followUpDateLabel(date: string) {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(date + 'T12:00:00Z'))
}

export const isOpen = (stage: Stage) => openStages.some((openStage) => openStage === stage)

export function formatCompactEnquiryValue({ amount, currency }: EnquiryValue) {
  const options: Intl.NumberFormatOptions = currency
    ? { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }
    : {}
  return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : undefined, {
    ...options, notation: 'compact', minimumFractionDigits: amount >= 1000 ? 1 : 0, maximumFractionDigits: 1,
  }).format(amount)
}

export function formatEnquiryListValue(amount: number | null, currency: string | null) {
  if (amount == null) return null
  const options: Intl.NumberFormatOptions = { minimumFractionDigits: 0, maximumFractionDigits: 2 }
  if (currency && /^[A-Z]{3}$/.test(currency)) {
    Object.assign(options, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
  }
  return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : undefined, options).format(amount)
}

export function formatEnquiryEstimate(amount: number | null, currency: string | null) {
  if (amount == null) return null
  const options: Intl.NumberFormatOptions = currency && /^[A-Z]{3}$/.test(currency)
    ? { style: 'currency', currency, currencyDisplay: 'code' }
    : {}
  return new Intl.NumberFormat(undefined, options).format(amount)
}

export const contactOutcomes = [
  { value: 'no_answer', label: 'No answer' },
  { value: 'spoke', label: 'Reached' },
  { value: 'callback_requested', label: 'Callback requested' },
  { value: 'portfolio_requested', label: 'Portfolio requested' },
  { value: 'portfolio_shared', label: 'Portfolio shared' },
  { value: 'details_received', label: 'Project details received' },
  { value: 'sent', label: 'Sent' },
  { value: 'replied', label: 'Replied' },
  { value: 'no_reply', label: 'No reply' },
  { value: 'held', label: 'Held' },
  { value: 'rescheduled', label: 'Rescheduled' },
  { value: 'no_show', label: 'No-show' },
]

export function contactOutcomeLabel(outcome?: string | null) {
  return contactOutcomes.find(({ value }) => value === outcome)?.label
}
