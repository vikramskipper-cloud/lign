import { useId, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { defaultRegional, useStudioPreferences } from '@/features/organization/preferences'
import { DatePicker } from '@/ui/DatePicker'
import { DialogClose, Modal } from '@/ui/dialog'
import { saveEnquiryChanges, studioToday } from './enquiryPresentation'
import { crmError, crmRpc, type Enquiry } from './queries'

export function ReopenEnquiry({ enquiry, onClose }: { enquiry: Enquiry; onClose: () => void }) {
  const id = useId()
  const cache = useQueryClient()
  const flight = useRef(false)
  const [date, setDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const regional = useStudioPreferences(enquiry.organization_id).data?.regional
  const today = studioToday(regional?.timeZone ?? defaultRegional.timeZone)
  const previous = useQuery({
    queryKey: ['crm', 'lost-follow-up', enquiry.id, enquiry.updated_at],
    queryFn: () => crmRpc<{ previousDate: string } | null>('crm_lost_follow_up', { p_enquiry: enquiry.id }),
  })
  const previousDate = previous.data?.previousDate
  const expired = previousDate && previousDate < today

  async function reopen() {
    if (flight.current) return
    flight.current = true
    setBusy(true)
    setError('')
    try {
      await saveEnquiryChanges(enquiry, {
        status: 'reopen', reschedule_on_reopen: Boolean(expired), follow_up_on: date || null,
      })
      onClose()
      await cache.invalidateQueries({ queryKey: ['crm'] })
    } catch (failure) {
      setError(crmError(failure, 'Could not reopen this enquiry.'))
    } finally {
      flight.current = false
      setBusy(false)
    }
  }

  return <Modal size="sm" title="Reopen this enquiry?" subtitle="The enquiry goes back to its previous stage."
    onClose={onClose} dismissDisabled={busy} footer={<>
      <DialogClose type="button" disabled={busy}>Cancel</DialogClose>
      <button type="button" data-modal-primary disabled={busy || !previous.isSuccess} onClick={() => void reopen()}>
        {expired && !date ? 'Reopen without follow-up' : 'Reopen enquiry'}
      </button>
    </>}>
    <div className="crm-fields">
      {previous.isPending && <p role="status">Checking the previous follow-up…</p>}
      {previous.isError && <p role="alert">Could not check the previous follow-up. <button type="button" className="auth-link" onClick={() => void previous.refetch()}>Retry</button></p>}
      {previousDate && <p>{expired ? 'The previous follow-up date has passed.' : 'The previous follow-up will be restored.'}{' '}
        <time dateTime={previousDate}>{new Date(previousDate + 'T00:00:00').toLocaleDateString(undefined, { dateStyle: 'medium' })}</time>
      </p>}
      {expired && <div className="crm-field"><label htmlFor={id}>New follow-up date (optional)</label>
        <DatePicker id={id} label="New follow-up date" value={date} today={today} disablePast disabled={busy} onChange={setDate} />
      </div>}
      {error && <p className="crm-error" role="alert">{error}</p>}
    </div>
  </Modal>
}
