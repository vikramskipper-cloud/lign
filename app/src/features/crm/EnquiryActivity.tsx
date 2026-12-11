import { useState } from 'react'
import { Circle, Dot } from 'lucide-react'
import { DropdownMenuItem } from '@/ui/dropdown-menu'
import { Avatar, MoreActions } from './controls'
import { contactKinds, type ContactKind, type Touchpoint } from './LogContact'
import { contactOutcomeLabel, followUpDate, followUpDateLabel, formatEnquiryListValue, isOpen, studioToday } from './enquiryPresentation'
import { enquirySourceLabels } from './enquiryFormQueries'
import { stages, type Enquiry, type Stage } from './queries'

type EditableValue = string | number | { amount: number | null; currency: string | null } | null
type FieldChange = { field: string; before: EditableValue; after: EditableValue }

type ActivityDetail = Touchpoint['detail'] & {
  body?: string; to?: Stage; from?: Stage; reason?: string; closedStage?: Stage
  change?: string; version?: number; projectName?: string; changes?: FieldChange[]; automatic?: boolean
  assignment?: 'picked_up' | 'assigned' | 'reassigned' | 'returned'; assignee?: string; previousAssignee?: string; assignedBy?: string
}

export type EnquiryEvent = Omit<Touchpoint, 'detail' | 'created_at'> & {
  event: string; detail: ActivityDetail; created_at: string; actor_id: string | null
  follow_up_state?: 'current' | 'completed' | 'superseded' | 'cleared' | null
}

const labels = Object.fromEntries(stages)
const stageLabel = (stage?: Stage) => stage ? labels[stage] : 'Enquiry'

export function ContactComposer({ open, busy, start }: { open: boolean; busy: boolean; start: (kind: ContactKind) => void }) {
  return <div className="crm-nd-composer">
    <button type="button" disabled={busy} className="crm-nd-compose-start" onClick={() => start(open ? 'call' : 'note')}>
      {open ? 'Log a call, message or meeting…' : 'Add a note…'}
    </button>
    <div aria-label="Touchpoint types" role="group">
      {contactKinds.filter(({ value }) => open || value === 'note').map(({ value, label, icon: Icon }) =>
        <button type="button" className="crm-icon-button" key={value} aria-label={value === 'note' ? 'Add note' : 'Log ' + label.toLowerCase()}
          title={label} disabled={busy} onClick={() => start(value)}><Icon size={16} aria-hidden="true" /></button>)}
    </div>
  </div>
}

function SummaryText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false)
  const [clipped, setClipped] = useState(false)
  return <>
    <p className="crm-nd-entry-summary" data-expanded={expanded} ref={(node) => {
      if (node && !expanded) setClipped(node.scrollHeight > node.clientHeight)
    }}>{text}</p>
    {clipped && <button type="button" className="auth-link crm-nd-more" aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : 'Show more'}</button>}
  </>
}

export function enquiryActivitySentence(event: EnquiryEvent, enquiry: Enquiry, author?: string | null) {
  const { detail } = event
  switch (event.event) {
    case 'created':
      return enquiry.intake_channel === 'form' ? 'Enquiry received via website form.'
        : enquiry.intake_channel === 'webhook' ? 'Enquiry received via website integration.'
          : author ? author + ' created the enquiry.' : 'Enquiry created.'
    case 'assignee_changed': {
      const actor = detail.assignedBy ?? author ?? 'LIGN'
      switch (detail.assignment) {
        case 'picked_up': return actor + ' picked up this enquiry'
        case 'reassigned': return actor + ' reassigned from ' + detail.previousAssignee + ' to ' + detail.assignee
        case 'returned': return actor + ' returned this to the team queue'
        default: return actor + ' assigned this to ' + detail.assignee
      }
    }
    case 'won_outside_lign': return (author ?? 'LIGN') + ' recorded acceptance outside LIGN · ' + detail.note
    case 'enquiry_junked': return (author ?? 'LIGN') + ' marked this as junk · ' + detail.reason
    case 'enquiry_restored': return (author ?? 'LIGN') + ' restored this to ' + stageLabel(detail.to)
    case 'stage_corrected': return (author ?? 'LIGN') + ' corrected the stage to New · ' + detail.note
    case 'proposal_returned_to_scoping': return detail.reason ?? 'Proposal returned to draft'
    case 'stage_changed': {
      if (detail.automatic) {
        const kind = contactKinds.find(({ value }) => value === detail.kind)?.label.toLowerCase()
        const outcome = contactOutcomeLabel(detail.outcome)
        const trigger = kind && outcome ? ` (${kind}: ${outcome})` : ''
        return 'Moved to ' + stageLabel(detail.to) + ' automatically' + trigger
      }
      const actor = author ?? 'LIGN'
      if (detail.to === 'lost') return actor + ' marked this as lost' + (detail.reason ? ' · ' + detail.reason : '')
      if (detail.to && isOpen(detail.to) && (detail.from === 'lost' || detail.from === 'won')) return actor + ' reopened this at ' + stageLabel(detail.to)
      return actor + ' moved this to ' + stageLabel(detail.to)
    }
    case 'converted': return (enquiry.proposal_managed ? 'Started the project brief for ' : 'Converted to ') + (detail.projectName ?? 'project')
    case 'follow_up_changed': return detail.nextDate ? 'Follow-up rescheduled to ' + followUpDateLabel(detail.nextDate) : 'Follow-up cleared'
    case 'follow_up_cleared': return 'Follow-up cleared' + (detail.closedStage ? ' · marked as ' + detail.closedStage : '')
    case 'follow_up_recalculated': return 'Follow-up updated after ' + (detail.change === 'delete' ? 'deleting' : 'editing') + ' a contact'
    case 'follow_up_logged': return 'Logged a follow-up' + (detail.note ? ' · ' + detail.note : '')
    case 'project_removed': return 'Removed the linked project'
    case 'discovery_quote_sent': return 'Sent discovery quote V' + detail.version
    case 'discovery_quote_queued': return 'Queued discovery quote V' + detail.version
    case 'discovery_quote_withdrawn': return 'Withdrew discovery quote V' + detail.version
    case 'discovery_quote_accepted': return 'Accepted discovery quote V' + detail.version
    case 'discovery_quote_changes_requested': return 'Requested changes to discovery quote V' + detail.version
    default: return 'Updated the enquiry details'
  }
}

const fieldLabels: Record<string, string> = {
  title: 'enquiry title', name: 'contact name', company: 'company', email: 'email address',
  phone: 'phone number', project_type: 'project type', requirements: 'project requirements',
  intake_location: 'project location', estimated_value: 'estimated value', budget: 'budget range',
  timeline: 'timeline', source: 'source', workspace_id: 'workspace', assigned_user_id: 'assignee',
  client_id: 'linked client', notes: 'notes',
}

function valueLabel(field: string, value: EditableValue) {
  if (value === null || value === '') return 'None'
  if (typeof value === 'object') return formatEnquiryListValue(value.amount, value.currency) ?? 'None'
  if (field === 'source') return enquirySourceLabels[String(value)] ?? String(value)
  return String(value)
}

function changeSentence(change: FieldChange) {
  const before = valueLabel(change.field, change.before)
  const after = valueLabel(change.field, change.after)
  if (change.field === 'assigned_user_id') {
    if (!change.after) return 'returned this to the team queue'
    return change.before ? `reassigned from ${before} to ${after}` : `assigned this to ${after}`
  }
  if (change.field === 'estimated_value') {
    if (before === 'None' && after === 'None') return 'changed the enquiry currency'
    if (before === 'None') return 'set the value to ' + after
    if (after === 'None') return 'removed the value'
    return `changed the value from ${before} to ${after}`
  }
  if (change.field === 'title') return `renamed the enquiry from “${before}” to “${after}”`
  return `changed the ${fieldLabels[change.field] ?? 'enquiry field'} from “${before}” to “${after}”`
}

function DetailsEdited({ changes, author }: { changes?: FieldChange[]; author: string }) {
  if (!changes?.length) return <span>{author} updated the enquiry details</span>
  if (changes.length === 1) return <span>{author} {changeSentence(changes[0])}</span>
  return <details className="crm-nd-audit">
    <summary>{author} updated {changes.length} enquiry fields</summary>
    <ul>{changes.map((change) => <li key={change.field}>{changeSentence(change)}</li>)}</ul>
  </details>
}

function ActivityEntry({ event, enquiry, getAuthor, clock, editable, onEdit, onDelete, busy }: {
  event: EnquiryEvent; enquiry: Enquiry; getAuthor: (id: string | null) => string | null | undefined
  clock: Intl.DateTimeFormat; editable: boolean; onEdit: (entry: Touchpoint) => void; onDelete: (entry: Touchpoint) => void; busy: boolean
}) {
  const author = getAuthor(event.actor_id)
  const when = event.detail.occurredAt ?? event.created_at
  const time = <time className="crm-nd-time" dateTime={when}>{clock.format(new Date(when))}</time>
  const isNote = event.event === 'enquiry_note' || event.event === 'budget_note'
  if (!isNote && event.event !== 'contact_logged') return <li className="crm-nd-event crm-nd-system">
    <span className="crm-nd-event-icon"><Dot size={22} aria-hidden="true" /></span>
    {event.event === 'details_edited'
      ? <DetailsEdited changes={event.detail.changes} author={author ?? 'LIGN'} />
      : <span>{enquiryActivitySentence(event, enquiry, author)}</span>}{time}
  </li>

  const type = contactKinds.find(({ value }) => value === (isNote ? 'note' : event.detail.kind ?? 'call')) ?? contactKinds[0]
  const Icon = type.icon
  const current = event.id === enquiry.follow_up_set_by_touchpoint_id
  const nextDate = current ? enquiry.follow_up_on : event.detail.nextDate
  const portfolio = event.detail.portfolioUrl
  const summary = event.detail.note ?? event.detail.body
  const outcome = contactOutcomeLabel(event.detail.outcome)
  return <li className="crm-nd-event">
    <span className="crm-nd-event-icon"><Icon size={15} aria-hidden="true" /></span>
    <div className="crm-nd-event-content">
      <div className="crm-nd-event-title"><strong>{type.label}</strong>
        {!isNote && outcome && <span className="crm-nd-outcome">{outcome}</span>}
        {time}
        {editable && event.event !== 'budget_note' && <MoreActions label={isNote ? 'Note actions' : 'Contact entry actions'}>
          <DropdownMenuItem disabled={busy} onSelect={() => onEdit(event)}>{isNote ? 'Edit note' : 'Edit contact'}</DropdownMenuItem>
          <DropdownMenuItem disabled={busy} onSelect={() => onDelete(event)}>{isNote ? 'Delete note' : 'Delete contact entry'}</DropdownMenuItem>
        </MoreActions>}
      </div>
      {summary && <SummaryText text={summary} />}
      {typeof portfolio === 'string' && /^https?:\/\//i.test(portfolio) &&
        <a className="auth-link" href={portfolio} target="_blank" rel="noreferrer noopener">View shared portfolio</a>}
      {!isNote && <div className="crm-nd-entry-follow-up">
        {current ? nextDate ? `Next: ${enquiry.next_follow_up_action ?? 'Follow-up'} · ${followUpDateLabel(nextDate)}` : null
          : event.follow_up_state === 'completed' ? '✓ Followed up'
            : nextDate && <><s>{followUpDateLabel(nextDate)}</s> · {event.follow_up_state === 'cleared' ? 'cleared' : 'replaced'}</>}
      </div>}
      <div className="crm-nd-event-author"><Avatar name={author ?? 'LIGN'} />{author ?? 'LIGN'}</div>
    </div>
  </li>
}

export function EnquiryActivity({ enquiry, events, getAuthor, userId, admin, busy, locked, onEdit, onDelete }: {
  enquiry: Enquiry; events: EnquiryEvent[]; getAuthor: (id: string | null) => string | null | undefined
  userId?: string; admin: boolean; busy: boolean; locked?: boolean
  onEdit: (entry: Touchpoint) => void; onDelete: (entry: Touchpoint) => void
}) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const today = studioToday(timeZone)
  const yesterday = followUpDate(today, -1)
  const day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const clock = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true })
  const when = (entry: EnquiryEvent) => entry.detail.occurredAt ?? entry.created_at
  const creation: EnquiryEvent = { id: -1, event: 'created', created_at: enquiry.created_at, actor_id: enquiry.created_by, detail: {} }
  const groups = new Map<string, EnquiryEvent[]>()
  // Older corrections wrote both entries in the same transaction.
  const eventKey = (event: EnquiryEvent) => JSON.stringify([event.created_at, event.actor_id])
  const corrections = new Set(events.filter((event) => event.event === 'stage_corrected').map(eventKey))
  for (const event of [...events, creation].sort((a, b) => Date.parse(when(b)) - Date.parse(when(a)) || b.id - a.id)) {
    if (event.event === 'stage_changed' && event.detail.to === 'new'
      && event.detail.from !== 'won' && event.detail.from !== 'lost' && corrections.has(eventKey(event))) continue
    const dateParts = day.formatToParts(new Date(when(event)))
    const key = ['year', 'month', 'day'].map((part) => dateParts.find(({ type }) => type === part)?.value).join('-')
    const group = groups.get(key)
    if (group) group.push(event)
    else groups.set(key, [event])
  }
  return <section className="crm-nd-timeline" aria-label="Enquiry timeline">
    {[...groups].map(([key, group]) => <section key={key} className="crm-nd-day">
      <h3><Circle size={7} aria-hidden="true" />{key === today ? 'Today' : key === yesterday ? 'Yesterday' : followUpDateLabel(key)}</h3>
      <ol>{group.map((event) => <ActivityEntry key={event.id} event={event} enquiry={enquiry} getAuthor={getAuthor}
        clock={clock} editable={!locked && (admin || event.actor_id === userId)} busy={busy} onEdit={onEdit} onDelete={onDelete} />)}</ol>
    </section>)}
  </section>
}
