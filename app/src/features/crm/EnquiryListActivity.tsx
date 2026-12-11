import { useQuery } from '@tanstack/react-query'
import { Activity, FilePlus2, MessageCircle } from 'lucide-react'
import { useSession } from '@/auth/SessionProvider'
import { relative } from '@/lib/formatDate'
import { supabase } from '@/lib/supabase'
import { enquiryActivitySentence, type EnquiryEvent } from './EnquiryActivity'
import { contactKinds } from './LogContact'
import { contactOutcomeLabel, isOpen } from './enquiryPresentation'
import type { Enquiry } from './queries'

const dayMs = 86_400_000
const activityColumns = 'id,event,detail,created_at,actor_id'
const activityBatchSize = 60

type ActivityPreview = { contact?: EnquiryEvent; event?: EnquiryEvent }

async function fetchActivityBatch(org: string, ids: string[]) {
  const { data, error } = await supabase.from('crm_enquiries')
    .select(`id,contacts:crm_history(${activityColumns}),events:crm_history(${activityColumns})`)
    .eq('organization_id', org)
    .in('id', ids)
    .eq('contacts.event', 'contact_logged')
    .not('events.event', 'in', '(contact_logged,follow_up_baseline)')
    .order('detail->>occurredAt', { referencedTable: 'contacts', ascending: false, nullsFirst: false })
    .order('id', { referencedTable: 'contacts', ascending: false })
    .order('created_at', { referencedTable: 'events', ascending: false })
    .order('id', { referencedTable: 'events', ascending: false })
    .limit(1, { referencedTable: 'contacts' })
    .limit(1, { referencedTable: 'events' })
  if (error) throw error
  return data
}

export function useEnquiryListActivity(org: string, ids: string[], enabled: boolean) {
  const { user } = useSession()
  const enquiryIds = [...new Set(ids)].sort()
  return useQuery({
    queryKey: ['crm', user?.id, org, 'enquiry-list-activity', enquiryIds],
    enabled: Boolean(enabled && user && enquiryIds.length),
    queryFn: async () => {
      const batches = []
      for (let offset = 0; offset < enquiryIds.length; offset += activityBatchSize) {
        batches.push(fetchActivityBatch(org, enquiryIds.slice(offset, offset + activityBatchSize)))
      }
      const entries = (await Promise.all(batches)).flat()
      return new Map<string, ActivityPreview>(entries.map(({ id, contacts, events }) => [
        id, { contact: contacts[0] as EnquiryEvent | undefined, event: events[0] as EnquiryEvent | undefined },
      ]))
    },
  })
}

export function EnquiryListActivity({ item, preview }: { item: Enquiry; preview?: ActivityPreview }) {
  const contactAt = item.last_follow_up_at ?? preview?.contact?.detail.occurredAt ?? preview?.contact?.created_at
  const contact = preview?.contact
  const event = preview?.event
  const eventAt = event?.detail.occurredAt ?? event?.created_at
  const latestIsContact = contactAt && (!eventAt || Date.parse(contactAt) >= Date.parse(eventAt))
  const latestDate = latestIsContact ? contactAt : eventAt ?? item.created_at
  const outcome = contactOutcomeLabel(item.last_contact_outcome ?? contact?.detail.outcome)
  const matchingContact = contact && contactAt && Date.parse(contact.detail.occurredAt ?? contact.created_at) === Date.parse(contactAt)
  const note = event && (event.event === 'enquiry_note' || event.event === 'budget_note')
  const entryKind = latestIsContact ? matchingContact ? contact.detail.kind ?? 'call' : undefined : note ? 'note' : undefined
  const Icon = contactKinds.find(({ value }) => value === entryKind)?.icon
    ?? (latestIsContact ? MessageCircle : event ? Activity : FilePlus2)
  const summary = latestIsContact
    ? outcome ?? (matchingContact ? contact.detail.note?.trim() : undefined) ?? 'Contact logged'
    : event
      ? (note && (event.detail.note ?? event.detail.body)?.trim()) || enquiryActivitySentence(event, item, event.actor_id ? 'A team member' : undefined)
      : 'Enquiry received'
  const quiet = !item.junked_at && isOpen(item.status) && Date.now() - Date.parse(contactAt ?? item.created_at) >= 14 * dayMs

  return <div className="crm-list-activity">
    <div className="crm-list-activity-summary">
      {quiet && <span className="crm-list-quiet-dot" role="img" aria-label="No contact in 14 days" title="No contact in 14 days" />}
      <span className="crm-list-activity-text" title={summary}>{summary}</span>
    </div>
    <small><Icon size={12} aria-hidden="true" /><time dateTime={latestDate}>{relative(latestDate)}</time></small>
  </div>
}
