import { useId, useState } from 'react'
import { DialogClose, Modal } from '@/ui/dialog'

const reasons = ['Budget', 'Timing', 'Went with someone else', 'No response', 'Other']
export function LostReason({ busy, onClose, onSubmit }: {
  busy: boolean; onClose: () => void; onSubmit: (reason: string) => void
}) {
  const id = useId()
  const [reason, setReason] = useState('')
  const [other, setOther] = useState('')
  return <Modal size="sm" title="Mark enquiry as lost?" subtitle="Choose why the enquiry was lost." onClose={onClose} dismissDisabled={busy}
    footer={<><DialogClose type="button" disabled={busy}>Cancel</DialogClose><button type="submit" data-modal-primary form={id} disabled={busy || !reason || (reason === 'Other' && !other.trim())}>Mark as lost</button></>}>
    <form id={id} className="crm-fields" onSubmit={(event) => { event.preventDefault(); const value = reason === 'Other' ? other.trim() : reason; if (value && !busy) onSubmit(value) }}>
      <fieldset className="crm-reasons">
        <legend className="sr-only">Reason</legend>
        {reasons.map((item) => <label key={item}><input type="radio" name="reason" checked={reason === item} onChange={() => setReason(item)} /> {item}</label>)}
      </fieldset>
      {reason === 'Other' && <label className="crm-field">Other reason<input value={other} onChange={(event) => setOther(event.target.value)} maxLength={500} required /></label>}
    </form>
  </Modal>
}
