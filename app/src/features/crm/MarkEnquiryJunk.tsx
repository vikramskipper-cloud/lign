import { useId, useState } from 'react'
import { DialogClose, Modal } from '@/ui/dialog'
import { Field } from './EnquiryFields'

export function MarkEnquiryJunk({ busy, error, onClose, onSubmit }: {
  busy: boolean
  error: string
  onClose: () => void
  onSubmit: (reason: string) => void
}) {
  const id = useId()
  const [reason, setReason] = useState('')
  return <Modal size="sm" title="Mark this enquiry as junk?"
    subtitle="It will move to Junk and any scheduled follow-up will be cleared. An owner or admin can restore it."
    dismissDisabled={busy} onClose={onClose} footer={<>
      <DialogClose type="button" disabled={busy}>Cancel</DialogClose>
      <button type="submit" form={id} data-modal-primary disabled={busy || !reason.trim()}>Mark as junk</button>
    </>}>
    <form id={id} className="crm-fields" onSubmit={(event) => {
      event.preventDefault()
      if (!busy && reason.trim()) onSubmit(reason.trim())
    }}>
      <Field label="Reason"><textarea value={reason} rows={3} maxLength={500} required readOnly={busy}
        placeholder="e.g. Spam or duplicate of another enquiry" onChange={(event) => setReason(event.target.value)} /></Field>
      {error && <p className="crm-error" role="alert">{error}</p>}
    </form>
  </Modal>
}
