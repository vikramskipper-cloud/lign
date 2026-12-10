import { useId, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { defaultRegional, useStudioPreferences } from '@/features/organization/preferences'
import { DatePicker } from '@/ui/DatePicker'
import { DialogClose, Modal } from '@/ui/dialog'
import { CrmSelect } from './controls'
import { contactOutcomes, studioToday } from './enquiryPresentation'
import { crmError, crmRpc, type Enquiry } from './queries'
import { Field } from './EnquiryFields'

export function LogContact({ enquiry, onClose }: { enquiry: Enquiry; onClose: () => void }) {
  const id = useId()
  const cache = useQueryClient()
  const studio = useStudioPreferences(enquiry.organization_id)
  const today = studioToday(studio.data?.regional.timeZone ?? defaultRegional.timeZone)
  const [outcome, setOutcome] = useState('')
  const initialFollowUp = enquiry.follow_up_on ? 'keep' : 'none'
  const [followUp, setFollowUp] = useState(initialFollowUp)
  const [date, setDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const schedule = followUp === 'schedule'

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!outcome || busy || (schedule && !date)) return
    const values = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      await crmRpc('crm_log_contact', {
        p_enquiry: enquiry.id,
        p_expected: enquiry.updated_at,
        p_outcome: outcome,
        p_note: values.get('note'),
        p_portfolio_url: values.get('portfolio'),
        p_follow_up: followUp,
        p_next_date: schedule ? date : null,
        p_next_action: schedule ? values.get('action') : null,
      })
      await cache.invalidateQueries({ queryKey: ['crm'] })
      onClose()
    } catch (failure) {
      setError(crmError(failure, 'Could not log contact.'))
    } finally {
      setBusy(false)
    }
  }

  return <Modal size="md" title="Log contact" subtitle={enquiry.title} onClose={onClose} dismissDisabled={busy}
    dirty={outcome || followUp !== initialFollowUp || date ? true : undefined}
    className="lign-warm crm-modal" footer={<>
      <DialogClose type="button" data-modal-cancel disabled={busy}>Cancel</DialogClose>
      <button type="submit" data-modal-primary form={id} disabled={busy || !outcome || (schedule && !date)}>Save contact</button>
    </>}>
    <form id={id} className="crm-fields" onSubmit={save}>
      <div className="crm-field">
        <label htmlFor={id + '-outcome'}>Contact outcome</label>
        <CrmSelect id={id + '-outcome'} label="Contact outcome" value={outcome} options={contactOutcomes} placeholder="Choose an outcome" onChange={setOutcome} disabled={busy} />
      </div>
      <Field label="Note (optional)"><textarea name="note" rows={3} maxLength={1000}
        placeholder="e.g. Asked for hospitality projects and a call on Thursday" readOnly={busy} /></Field>
      {outcome === 'portfolio_shared' && <Field label="Portfolio link (optional)">
        <input name="portfolio" type="url" placeholder="https://yourstudio.com/work" maxLength={2000} readOnly={busy} />
      </Field>}
      <fieldset className="crm-fields" disabled={busy}>
        <legend className="mb-2 text-sm font-semibold">Next follow-up</legend>
        {enquiry.follow_up_on && <label className="flex items-center gap-2"><input type="radio" name="follow-up" value="keep"
          checked={followUp === 'keep'} onChange={() => setFollowUp('keep')} /> Keep scheduled follow-up</label>}
        <label className="flex items-center gap-2"><input type="radio" name="follow-up" value="schedule"
          checked={schedule} onChange={() => setFollowUp('schedule')} /> Schedule a follow-up</label>
        <label className="flex items-center gap-2"><input type="radio" name="follow-up" value="none"
          checked={followUp === 'none'} onChange={() => setFollowUp('none')} /> No follow-up planned</label>
      </fieldset>
      {schedule && <div className="crm-field-pair">
        <Field label="Next action"><input name="action" placeholder="e.g. Call back" maxLength={160} required readOnly={busy} /></Field>
        <div className="crm-field">
          <label htmlFor={id + '-date'}>Follow-up</label>
          <DatePicker id={id + '-date'} label="Follow-up" value={date} today={today} disablePast onChange={setDate} disabled={busy} />
        </div>
      </div>}
      {error && <p role="alert" className="crm-error">{error}</p>}
    </form>
  </Modal>
}
