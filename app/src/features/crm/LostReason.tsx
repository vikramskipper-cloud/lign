import { useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { crmRpc, type Enquiry } from './queries'
import { DialogClose, Modal } from '@/ui/dialog'

const reasons = ['Budget', 'Timing', 'Went with someone else', 'No response', 'Other']
export function LostReason({ enquiry, busy, error, onClose, onSubmit }: {
  enquiry?: Enquiry;
  busy: boolean; error?: string; onClose: () => void; onSubmit: (reason: string, closeProject: boolean) => void
}) {
  const id = useId()
  const [reason, setReason] = useState('')
  const [other, setOther] = useState('')
  const [closeProject, setCloseProject] = useState(false)
  const canClose = useQuery({
    queryKey: ['crm', 'can-close-enquiry-project', enquiry?.id, enquiry?.updated_at],
    enabled: Boolean(enquiry?.proposal_managed && enquiry.project_id),
    queryFn: () => crmRpc<boolean>('crm_can_close_enquiry_project', { p_enquiry: enquiry?.id }),
  })
  return <Modal size="sm" title="Mark enquiry as lost?" subtitle="Choose why the enquiry was lost." onClose={onClose} dismissDisabled={busy}
    footer={<><DialogClose type="button" disabled={busy}>Cancel</DialogClose><button type="submit" data-modal-primary form={id} disabled={busy || !reason || (reason === 'Other' && !other.trim())}>Mark as lost</button></>}>
    <form id={id} className="crm-fields" onSubmit={(event) => { event.preventDefault(); const value = reason === 'Other' ? other.trim() : reason; if (value && !busy) onSubmit(value, Boolean(canClose.data && closeProject)) }}>
      <fieldset className="crm-reasons">
        <legend className="sr-only">Reason</legend>
        {reasons.map((item) => <label key={item}><input type="radio" name="reason" checked={reason === item} onChange={() => setReason(item)} /> {item}</label>)}
      </fieldset>
      {canClose.data && <label className="crm-nd-suggestion">
        <input type="checkbox" checked={closeProject} disabled={busy} onChange={(event) => setCloseProject(event.target.checked)} />
        Close the linked project too
      </label>}
      {error && <p role="alert" className="crm-error">{error}</p>}
      {reason === 'Other' && <label className="crm-field">Other reason<input value={other} onChange={(event) => setOther(event.target.value)} maxLength={500} required /></label>}
    </form>
  </Modal>
}
