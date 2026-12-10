import { useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { DialogClose, Modal } from '@/ui/dialog'
import { InvitePicker } from '@/features/access/InvitePicker'
import { Avatar, CrmSelect } from './controls'
import { crmError, crmRpc, type Client, type Enquiry } from './queries'
import { clientIndustries, useClientProfile } from './clientRelationshipsQuery'
import { Field } from './EnquiryFields'

const formId = 'crm-record-form'

interface CrmFile { id: string; name: string; path: string; uploader: string }
export function References({ enquiry, admin }: { enquiry: Enquiry; admin: boolean }) {
  const { user } = useSession()
  const cache = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [error, setError] = useState('')
  const bucket = supabase.storage.from('crm-references')
  const key = ['crm', user?.id, 'files', enquiry.id]
  const files = useQuery({
    queryKey: key,
    queryFn: async (): Promise<CrmFile[]> => {
      const { data, error } = await supabase.from('crm_enquiry_files').select('id,name,path,uploader')
        .eq('enquiry_id', enquiry.id).eq('completed', true).order('created_at')
      if (error) throw error
      return data
    },
  })

  async function upload(file: File) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    let reserve: { id: string; path: string } | undefined
    try {
      reserve = await crmRpc('crm_reserve_file', { p_enquiry: enquiry.id, p_name: file.name, p_mime: file.type, p_bytes: file.size })
      if (!reserve) throw new Error('Missing reservation')
      const { error } = await bucket.upload(reserve.path, file, { contentType: file.type, upsert: false })
      if (error) throw error
      await crmRpc('crm_finish_file', { p_file: reserve.id })
      await cache.invalidateQueries({ queryKey: key })
      toast.success('Reference added.')
    } catch (error) {
      if (reserve) {
        await bucket.remove([reserve.path])
        await crmRpc('crm_finish_file', { p_file: reserve.id, p_remove: true }).catch(() => {})
      }
      setError(crmError(error, 'Could not upload the reference. Choose a PDF or image up to 20 MB.'))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  async function download(file: CrmFile) {
    const { data, error } = await bucket.createSignedUrl(file.path, 60, { download: file.name })
    if (error || !data) { setError('Could not open this file.'); return }
    window.location.assign(data.signedUrl)
  }

  return <section className="crm-nd-references" aria-label="References">
    <div className="crm-section-header"><h4>References</h4>
      <button type="button" className="management-button" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Uploading…' : 'Add reference'}</button>
    </div>
    <input ref={input} type="file" hidden aria-label="Upload reference" accept="application/pdf,image/png,image/jpeg,image/webp"
      onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void upload(file) }} />
    {files.isError && <p role="alert">Could not load references. <button type="button" onClick={() => void files.refetch()}>Retry</button></p>}
    {error && <p role="alert">{error}</p>}
    {files.data?.length ? <ul className="crm-related">{files.data.map((file) => (
      <li key={file.id}>
        <button type="button" className="auth-link" onClick={() => void download(file)}>{file.name}</button>
        {(admin || user?.id === file.uploader) && <button type="button" className="management-text-button" disabled={busy}
          aria-label={'Remove ' + file.name} onClick={async () => {
            if (running.current) return
            running.current = true
            setBusy(true)
            setError('')
            try {
              const { error } = await bucket.remove([file.path])
              if (error) throw error
              await crmRpc('crm_finish_file', { p_file: file.id, p_remove: true })
              await cache.invalidateQueries({ queryKey: key })
            } catch { setError('Could not remove this reference.') }
            finally { running.current = false; setBusy(false) }
          }}>Remove</button>}
      </li>
    ))}</ul> : !files.isPending && !files.isError ? <p>No references yet.</p> : null}
  </section>
}

export function CrmEditor({ client, close, saved }: { client: Client; close: () => void; saved: (id: string) => void }) {
  const clientProfile = useClientProfile(client)
  const [industry, setIndustry] = useState(client?.industry ?? '')
  const [relationshipLead, setRelationshipLead] = useState(client?.relationship_lead_id ?? '')
  const [changed, setChanged] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submitting = useRef(false)
  const cache = useQueryClient()
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    setError('')
    const form = new FormData(event.currentTarget)
    try {
      const fields = Object.fromEntries(form)
      const id = await crmRpc<string>('crm_update_client_profile', {
        p_client: client.id, p_expected: client.updated_at, p_data: { ...fields, kind: client.kind, client_since: client.client_since, relationship_lead_id: relationshipLead },
      })
      await cache.invalidateQueries({ queryKey: ['crm'] })
      toast.success('Client saved.')
      saved(id)
    } catch (failure) {
      setError(crmError(failure, 'Could not save. Check the fields and try again.'))
    } finally { submitting.current = false; setBusy(false) }
  }

  const footer = <><DialogClose type="button" data-modal-cancel disabled={busy}>Cancel</DialogClose>
    <button type="submit" data-modal-primary form={formId} disabled={busy || !clientProfile.data}>{busy ? 'Saving…' : 'Save'}</button></>

  return <Modal size="md" title="Edit details" onClose={close} dirty={changed} dismissDisabled={busy} footer={footer}>
    <form id={formId} className="crm-fields" onSubmit={save} onChange={() => setChanged(true)}>
      <Field label="Name"><input name="name" required maxLength={160} defaultValue={client.name} /></Field>
      <Field label="Website"><input name="website" type="url" maxLength={300} defaultValue={client.website ?? ''} /></Field>
      <Field label="Address"><input name="address" maxLength={2000} defaultValue={client.address ?? ''} /></Field>
      <div className="crm-field"><span>Industry</span><CrmSelect label="Industry" name="industry" value={industry} options={[
        { value: '', label: 'Select industry' }, ...clientIndustries.map((value) => ({ value, label: value })),
      ]} onChange={(value) => { setIndustry(value); setChanged(true) }} disabled={busy} /></div>
      <InvitePicker label="Relationship lead" searchLabel="Search studio members" value={relationshipLead} disabled={busy || !clientProfile.data}
        choices={[{ id: '', name: 'No relationship lead' }, ...(clientProfile.data?.members ?? []).map((member) => ({
          id: member.id, name: member.name, icon: <Avatar name={member.name} />,
        }))]} onChange={(value) => { setRelationshipLead(value); setChanged(true) }} />
      {clientProfile.isError && <p role="alert">Could not load studio members. <button type="button" onClick={() => void clientProfile.refetch()}>Retry</button></p>}
      {error && <p className="crm-error" role="alert">{error}</p>}
    </form>
  </Modal>

}
