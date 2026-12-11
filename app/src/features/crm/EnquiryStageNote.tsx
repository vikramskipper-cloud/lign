import { useId, useState } from 'react'
import { DialogClose, Modal } from '@/ui/dialog'

export function EnquiryStageNote({ kind, busy, error, onClose, onSubmit }: {
  kind: 'won' | 'correct'; busy: boolean; error?: string
  onClose: () => void; onSubmit: (note: string) => void
}) {
  const id = useId()
  const [note, setNote] = useState('')
  const won = kind === 'won'
  return <Modal size="sm" title={won ? 'Record acceptance outside LIGN' : 'Correct enquiry stage?'}
    subtitle={won ? 'Record how the client accepted the work.' : 'Return the enquiry to New and record why.'}
    onClose={onClose} dismissDisabled={busy} footer={<>
      <DialogClose type="button" disabled={busy}>Cancel</DialogClose>
      <button type="submit" form={id} data-modal-primary disabled={busy || !note.trim()}>
        {won ? 'Record as won' : 'Return to New'}
      </button>
    </>}>
    <form id={id} className="crm-fields" onSubmit={(event) => {
      event.preventDefault()
      if (!busy && note.trim()) onSubmit(note.trim())
    }}>
      <label className="crm-field">
        {won ? 'Acceptance details' : 'Reason for correction'}
        <textarea value={note} onChange={(event) => setNote(event.target.value)} readOnly={busy} required maxLength={500} rows={3}
          placeholder={won ? 'e.g. Accepted by email on 10 December' : 'e.g. Contact was logged against the wrong enquiry'} />
      </label>
      {error && <p role="alert" className="crm-error">{error}</p>}
    </form>
  </Modal>
}
