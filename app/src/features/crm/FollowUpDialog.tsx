import { useId, useRef, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { DatePicker } from '@/ui/DatePicker'
import { DialogClose, Modal } from '@/ui/dialog'
import { Field } from './EnquiryFields'
import { enquiryName, followUpDate, saveEnquiryChanges, useEnquiryToday } from './enquiryPresentation'
import { crmError, crmRpc, type Enquiry } from './queries'

export function FollowUpDialog({ enquiry, reopen = false, restore = false, onClose }: { enquiry: Enquiry; reopen?: boolean; restore?: boolean; onClose: () => void }) {
  const id = useId()
  const cache = useQueryClient()
  const flight = useRef(false)
  const reset = reopen || restore
  const canSchedule = !restore || enquiry.status !== 'lost'
  const [date, setDate] = useState(reset ? '' : enquiry.follow_up_on ?? '')
  const [action, setAction] = useState(reset ? '' : enquiry.next_follow_up_action ?? '')
  const [schedule, setSchedule] = useState(!reset)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const today = useEnquiryToday(enquiry.organization_id)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (flight.current || schedule && (!date || date < today)) return
    flight.current = true
    setBusy(true)
    setError('')
    try {
      if (restore) await crmRpc('crm_manage_enquiry_junk', {
        p_enquiry: enquiry.id, p_expected: enquiry.updated_at, p_action: 'restore',
        p_follow_up: schedule ? date : null, p_next_action: schedule ? action : null,
      })
      else await saveEnquiryChanges(enquiry, {
        ...(reopen ? { status: 'reopen', reschedule_on_reopen: schedule } : {}),
        follow_up_on: schedule ? date : null, next_follow_up_action: schedule ? action : null,
      })
      await Promise.all(['crm', 'notification'].map((key) => cache.invalidateQueries({ queryKey: [key] })))
      onClose()
    } catch (failure) {
      setError(crmError(failure, restore ? 'Could not restore this enquiry.' : reopen ? 'Could not reopen this enquiry.' : 'Could not save the follow-up.'))
    } finally {
      flight.current = false
      setBusy(false)
    }
  }

  const title = restore ? 'Restore this enquiry?' : reopen ? 'Reopen this enquiry?' : enquiry.follow_up_on ? 'Reschedule follow-up' : 'Plan a follow-up'
  return <Modal size="sm" title={title} subtitle={reset ? 'The enquiry goes back to its previous stage.' : enquiryName(enquiry)}
    onClose={onClose} dismissDisabled={busy} footer={<>
      <DialogClose type="button" disabled={busy}>Cancel</DialogClose>
      <button type="submit" form={id} data-modal-primary disabled={busy || schedule && (!date || date < today)}>
        {restore ? 'Restore enquiry' : reopen ? 'Reopen enquiry' : schedule ? 'Save follow-up' : 'Clear follow-up'}
      </button>
    </>}>
    <form className="crm-fields" id={id} onSubmit={save}>
      {canSchedule && (reset || enquiry.follow_up_on) && <fieldset className="crm-fields" disabled={busy}>
        <legend className="mb-2 text-sm font-semibold">Next follow-up</legend>
        <label className="flex items-center gap-2"><input type="radio" name="follow-up" checked={schedule}
          onChange={() => setSchedule(true)} /> Schedule a follow-up</label>
        <label className="flex items-center gap-2"><input type="radio" name="follow-up" checked={!schedule}
          onChange={() => setSchedule(false)} /> No follow-up planned</label>
      </fieldset>}
      {schedule && <>
        <div className="crm-field">
          <label htmlFor={id + '-date'}>Follow-up date</label>
          <DatePicker id={id + '-date'} label="Follow-up" value={date} today={today} disablePast disabled={busy} onChange={setDate} />
          {!reset && <div className="flex gap-2">
            <button type="button" className="auth-link" disabled={busy} onClick={() => setDate(followUpDate(today, 1))}>Tomorrow</button>
            <button type="button" className="auth-link" disabled={busy} onClick={() => setDate(followUpDate(today, 7))}>Next week</button>
          </div>}
        </div>
        <Field label="Next action (optional)"><input maxLength={160} value={action} readOnly={busy}
          placeholder="e.g. Call back" onChange={(event) => setAction(event.currentTarget.value)} /></Field>
      </>}
      {error && <p className="crm-error" role="alert">{error}</p>}
    </form>
  </Modal>
}
