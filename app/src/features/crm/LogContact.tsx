import { useId, useRef, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Mail, MapPin, MessageCircle, Phone, StickyNote } from 'lucide-react'
import { defaultRegional, useStudioPreferences } from '@/features/organization/preferences'
import { DatePicker } from '@/ui/DatePicker'
import { DialogClose, Modal } from '@/ui/dialog'
import { CrmSelect } from './controls'
import { contactOutcomes, enquiryName, followUpDate, studioToday } from './enquiryPresentation'
import { crmError, crmRpc, type Enquiry } from './queries'
import { Field } from './EnquiryFields'

export const contactKinds = [
  { value: 'call', label: 'Call', icon: Phone },
  { value: 'whatsapp', label: 'WhatsApp', icon: MessageCircle },
  { value: 'email', label: 'Email', icon: Mail },
  { value: 'meeting', label: 'Meeting', icon: CalendarDays },
  { value: 'site_visit', label: 'Site visit', icon: MapPin },
  { value: 'note', label: 'Note', icon: StickyNote },
] as const

export type ContactKind = typeof contactKinds[number]['value']
export type Touchpoint = {
  id: number
  created_at?: string
  detail: { kind?: ContactKind; occurredAt?: string; outcome?: string; followUp?: string; nextDate?: string; nextAction?: string; note?: string; portfolioUrl?: string }
}

const contactOptions = contactKinds.map(({ value, label, icon: Icon }) => ({ value, label, icon: <Icon size={16} /> }))
const messageOutcomes = ['sent', 'replied', 'no_reply']
const meetingOutcomes = ['held', 'rescheduled', 'no_show']
const outcomesByKind: Record<ContactKind, string[]> = {
  call: ['no_answer', 'spoke', 'callback_requested'],
  whatsapp: messageOutcomes,
  email: messageOutcomes,
  meeting: meetingOutcomes,
  site_visit: meetingOutcomes,
  note: [],
}
const reachedOutcomes = ['spoke', 'replied', 'held']
const followUpChoices = [{ label: 'Tomorrow', days: 1 }, { label: 'In 3 days', days: 3 }, { label: 'Next week', days: 7 }]

export function LogContact({ enquiry, touchpoint, initialKind = 'call', advanceToContacted = false, onClose }: {
  enquiry: Enquiry; touchpoint?: Touchpoint; initialKind?: ContactKind; advanceToContacted?: boolean; onClose: () => void
}) {
  const id = useId()
  const cache = useQueryClient()
  const flight = useRef(false)
  const studio = useStudioPreferences(enquiry.organization_id)
  const zone = studio.data?.regional.timeZone ?? defaultRegional.timeZone
  const today = studioToday(zone)
  const viewerZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const localToday = studioToday(viewerZone)
  const firstContactDay = studioToday(viewerZone, new Date(enquiry.created_at))
  const [kind, setKind] = useState(touchpoint?.detail.kind ?? initialKind)
  const [outcome, setOutcome] = useState(touchpoint?.detail.outcome ?? '')
  const initialFollowUp = touchpoint?.detail.followUp ?? (enquiry.follow_up_on ? 'keep' : 'none')
  const canKeep = touchpoint ? initialFollowUp === 'keep' : Boolean(enquiry.follow_up_on)
  const [followUp, setFollowUp] = useState(initialFollowUp)
  const [date, setDate] = useState(touchpoint?.detail.nextDate ?? '')
  const [contactDate, setContactDate] = useState('')
  const [contactTime, setContactTime] = useState('')
  const [busy, setBusy] = useState(false)
  const [calendar, setCalendar] = useState<'contact' | 'follow-up' | null>(null)
  const [error, setError] = useState('')
  const isNote = kind === 'note'
  const schedule = followUp === 'schedule'
  const validOutcomes = outcomesByKind[kind]
  const legacyOutcome = kind === (touchpoint?.detail.kind ?? 'call') ? touchpoint?.detail.outcome : undefined
  const options = contactOutcomes.filter(({ value }) => validOutcomes.includes(value) || value === legacyOutcome)
  const showSuggestion = !touchpoint && !isNote && (enquiry.status === 'new' || enquiry.stage_review_reason) && reachedOutcomes.includes(outcome)
  const contactTypes = touchpoint ? contactOptions.filter(({ value }) => (value === 'note') === isNote) : contactOptions
  const originalWhen = touchpoint?.detail.occurredAt ?? touchpoint?.created_at
  const localClock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (flight.current || (!isNote && (!outcome || schedule && !date))) return
    let occurredAt: string | undefined
    if (contactDate) {
      if (contactDate < firstContactDay || contactDate > localToday) {
        setError('Choose a contact date between the day the enquiry was received and today.')
        return
      }
      const [clock, period] = contactTime.trim().toUpperCase().split(/\s+/)
      const [hours, minutes] = (clock ?? '').split(':').map(Number)
      if (!/^(0?[1-9]|1[0-2]):[0-5][0-9]\s+[AP]M$/i.test(contactTime.trim())) {
        setError('Enter a time like 3:30 PM.')
        return
      }
      const localHour = hours % 12 + (period === 'PM' ? 12 : 0)
      const timestamp = new Date(contactDate + 'T00:00:00')
      timestamp.setHours(localHour, minutes, 0, 0)
      if (timestamp.getHours() !== localHour || timestamp.getMinutes() !== minutes) {
        setError('Choose a time that exists on that date in your time zone.')
        return
      }
      occurredAt = timestamp.toISOString()
    }
    flight.current = true
    const values = new FormData(event.currentTarget)
    const draft = {
      kind, outcome, note: values.get('note'), portfolioUrl: values.get('portfolio'), followUp,
      nextDate: schedule ? date : null, nextAction: schedule ? values.get('action') : null,
      ...(occurredAt ? { occurredAt, timeZone: viewerZone } : {}),
    }
    setBusy(true)
    setError('')
    try {
      if (touchpoint) {
        await crmRpc('crm_change_touchpoint', {
          p_enquiry: enquiry.id, p_expected: enquiry.updated_at, p_touchpoint: touchpoint.id, p_change: 'edit', p_data: draft,
        })
      } else {
        await crmRpc('crm_log_enquiry_touchpoint', { p_enquiry: enquiry.id, p_expected: enquiry.updated_at, p_data: draft })
      }
      await Promise.all(['crm', 'notification'].map((key) => cache.invalidateQueries({ queryKey: [key] })))
      onClose()
    } catch (failure) {
      setError(crmError(failure, touchpoint ? 'Could not update the entry.' : 'Could not log the entry.'))
    } finally { flight.current = false; setBusy(false) }
  }

  return <Modal size="md" title={touchpoint ? (isNote ? 'Edit note' : 'Edit contact') : (isNote ? 'Add note' : 'Log contact')}
    subtitle={enquiryName(enquiry)} onClose={onClose} dismissDisabled={busy} className="lign-warm crm-modal"
    onEscapeKeyDown={(event) => {
      if (!calendar) return
      event.preventDefault()
      setCalendar(null)
    }} footer={<>
      <DialogClose type="button" data-modal-cancel disabled={busy}>Cancel</DialogClose>
      <button type="submit" data-modal-primary form={id} disabled={busy || !isNote && (!outcome || schedule && !date)}>
        {isNote ? 'Save note' : touchpoint ? 'Save contact' : 'Log contact'}
      </button>
    </>}>
    <form id={id} className="crm-fields" onSubmit={save}>
      <div className="crm-field-pair">
        <div className="crm-field">
          <label htmlFor={id + '-kind'}>Type</label>
          <CrmSelect id={id + '-kind'} label="Type" showSelectedIcon value={kind} options={contactTypes} onChange={(next) => {
            if (next === kind) return
            setKind(next)
            if (!outcomesByKind[next].includes(outcome)) setOutcome('')
          }} disabled={busy} />
        </div>
        <div className="crm-field">
          <label htmlFor={id + '-when'}>When</label>
          <DatePicker id={id + '-when'} label="Contact date" value={contactDate} today={localToday} minDate={firstContactDay} disableFuture
            open={calendar === 'contact'} onOpenChange={(open) => setCalendar(open ? 'contact' : null)} placeholder={originalWhen
            ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', hour12: true }).format(new Date(originalWhen)) : 'Now'}
            onChange={(next) => {
              setContactDate(next)
              if (next && !contactTime) setContactTime(localClock.format(originalWhen ? new Date(originalWhen) : new Date()))
            }} disabled={busy} />
        </div>
      </div>
      {contactDate && <Field label="Local time"><input value={contactTime} onChange={(event) => setContactTime(event.target.value)}
        placeholder="3:30 PM" required readOnly={busy} /></Field>}
      {!isNote && <fieldset className="crm-nt-options" aria-label="Contact outcome">
        <legend>Contact outcome</legend>
        <div>{options.map(({ value, label }) => <label key={value} data-selected={outcome === value}>
          <input type="radio" name="outcome" value={value} checked={outcome === value} disabled={busy} onChange={() => setOutcome(value)} />{label}
        </label>)}</div>
      </fieldset>}
      <Field label={isNote ? 'Note' : 'What happened?'}><textarea name="note" defaultValue={touchpoint?.detail.note} rows={3}
        required={isNote} maxLength={isNote ? 10000 : 1000} readOnly={busy} /></Field>
      {!isNote && <Field label="Portfolio link (optional)">
        <input name="portfolio" defaultValue={touchpoint?.detail.portfolioUrl} type="url" placeholder="https://yourstudio.com/work" readOnly={busy} />
      </Field>}
      {!isNote && <>
        <fieldset className="crm-nt-options" aria-label="Next follow-up">
          <legend>Next follow-up</legend>
          <div>
            {canKeep && <label data-selected={followUp === 'keep'}><input type="radio" name="follow-up" checked={followUp === 'keep'} onChange={() => setFollowUp('keep')} /> Keep scheduled</label>}
            <label data-selected={schedule}><input type="radio" name="follow-up" checked={schedule} onChange={() => setFollowUp('schedule')} /> Schedule a follow-up</label>
            <label data-selected={followUp === 'none'}><input type="radio" name="follow-up" checked={followUp === 'none'} onChange={() => setFollowUp('none')} /> No follow-up</label>
          </div>
        </fieldset>
        {schedule && <>
          <div className="crm-field-pair">
            <Field label="Next step"><input name="action" defaultValue={touchpoint?.detail.nextAction} placeholder="e.g. Call back" maxLength={160} required readOnly={busy} /></Field>
            <div className="crm-field">
              <label htmlFor={id + '-date'}>Follow-up</label>
              <DatePicker id={id + '-date'} label="Follow-up" value={date} today={today} disablePast onChange={setDate} disabled={busy}
                open={calendar === 'follow-up'} onOpenChange={(open) => setCalendar(open ? 'follow-up' : null)} />
            </div>
          </div>
          <div className="crm-nd-presets">{followUpChoices.map(({ label, days }) =>
            <button type="button" key={label} className="management-button" aria-pressed={date === followUpDate(today, days)}
              disabled={busy} onClick={() => setDate(followUpDate(today, days))}>{label}</button>)}</div>
        </>}
        {showSuggestion && <p className="crm-muted">This will move the enquiry to Contacted.</p>}
      </>}
      {advanceToContacted && !showSuggestion && <p className="crm-muted">Choose Reached, Replied, or Held to move the enquiry to Contacted.</p>}
      {error && <p role="alert" className="crm-error">{error}</p>}
    </form>
  </Modal>
}
