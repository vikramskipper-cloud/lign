import { useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { DialogClose, Drawer } from '@/ui/dialog'
import { useWorkspaceMemberOptions } from '@/features/projects/newProject'
import { CrmSelect } from './controls'
import { crmError, crmRpc, emptyCrmFilters, useCrmList, type Client, type CrmTab, type Enquiry } from './queries'
import type { WorkspaceRow } from '@/shell/queries'
import { clientIndustries, useClientProfile } from './clientRelationshipsQuery'
import { EnquiryFields, Field } from './EnquiryFields'

const formId = 'crm-record-form'

interface CrmFile { id: string; name: string; path: string; uploader: string }
interface CrmEditorProps {
  tab: CrmTab
  org: string
  forClient?: Client
  record?: Client
  workspace: string
  options: WorkspaceRow[]
  close: () => void
  openRecord: (id: string, tab: CrmTab) => void
}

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

  return <section className="crm-drawer-section">
    <div className="crm-section-header"><h3>References</h3>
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

export function CrmEditor({ tab, org, record, workspace: initial, options, close, openRecord, forClient }: CrmEditorProps) {
  const client = record
  const clientProfile = useClientProfile(client)
  const [workspace, setWorkspace] = useState(initial)
  const [kind, setKind] = useState<Client['kind']>(client?.kind ?? 'individual')
  const [source, setSource] = useState('manual')
  const [assignee, setAssignee] = useState('')
  const [linked, setLinked] = useState(forClient?.id ?? '')
  const [changed, setChanged] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const submitting = useRef(false)
  const cache = useQueryClient()
  const members = useWorkspaceMemberOptions(tab === 'enquiries' && workspace ? workspace : undefined)
  const clients = useCrmList(org, 'clients', { ...emptyCrmFilters, search, enabled: tab === 'enquiries' })
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    setError('')
    const form = new FormData(event.currentTarget)
    try {
      const fields = Object.fromEntries(form)
      const id = client ? await crmRpc<string>('crm_update_client_profile', {
        p_client: client.id, p_expected: client.updated_at, p_data: fields,
      }) : await crmRpc<string>('crm_save_enquiry', {
        p_workspace: workspace || null, p_id: null, p_data: { ...fields, organization_id: org }, p_expected: null,
      })
      const refresh = cache.invalidateQueries({ queryKey: ['crm'] })
      if (tab === 'clients') await refresh
      toast.success(tab === 'enquiries' ? 'Enquiry saved.' : 'Client saved.')
      openRecord(id, tab)
    } catch (failure) {
      setError(crmError(failure, 'Could not save. Check the fields and try again.'))
    } finally { submitting.current = false; setBusy(false) }
  }

  return <Drawer title={tab === 'enquiries' ? 'New enquiry' : 'Edit client'}
    onClose={close} dirty={changed} dismissDisabled={busy} width={460} className="lign-warm crm-modal"
    footer={<><DialogClose type="button" data-modal-cancel disabled={busy}>Cancel</DialogClose>
      <button type="submit" data-modal-primary form={formId} disabled={busy || Boolean(client && !clientProfile.data)}>{busy ? 'Saving…' : 'Save'}</button></>}>
    <form id={formId} className="crm-fields" onSubmit={save} onChange={() => setChanged(true)}>
      {error && <p className="crm-error" role="alert">{error}</p>}
      {tab === 'enquiries' ? <>
        <Field label="Enquiry title"><input name="title" required maxLength={120} /></Field>
        <EnquiryFields enquiry={forClient ? { name: forClient.name } : undefined} />
        <div className="crm-field"><span>Workspace</span><CrmSelect label="Workspace" value={workspace}
          options={[{ value: '', label: 'Unassigned' }, ...options.map((item) => ({ value: item.id, label: item.name }))]}
          onChange={(value) => { setWorkspace(value); setAssignee(''); setChanged(true) }} /></div>
        {workspace && <div className="crm-field"><span>Assignee</span><CrmSelect label="Assignee" name="assigned_member_id" value={assignee}
          options={[{ value: '', label: 'Unassigned' }, ...(members.data ?? []).map((item) => ({ value: item.memberId, label: item.name }))]}
          onChange={(value) => { setAssignee(value); setChanged(true) }} /></div>}
        <div className="crm-field"><span>Source</span><CrmSelect label="Source" name="source" value={source}
          options={['manual', 'form', 'referral', 'other'].map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }))}
          onChange={(value) => { setSource(value); setChanged(true) }} /></div>
        <Field label="Follow-up date"><input name="follow_up_on" type="date" /></Field>
        <div className="crm-field-pair">
          <Field label="Estimated value"><input name="estimated_value" type="number" min="0" step="0.01" /></Field>
          <Field label="Currency"><input name="currency" maxLength={3} pattern="[A-Za-z]{3}" /></Field>
        </div>
        {forClient ? <p>Client · {forClient.name}</p> : <>
          <Field label="Find existing client"><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></Field>
          <div className="crm-field"><span>Client</span><CrmSelect label="Client" value={linked}
            options={[{ value: '', label: 'No client linked' }, ...(clients.data?.rows ?? []).map((item) => ({ value: item.id, label: item.name }))]}
            onChange={(value) => { setLinked(value); setChanged(true) }} /></div>
        </>}
        <input type="hidden" name="client_id" value={linked} />
      </> : <>
        <div className="crm-field"><span>Client type</span><CrmSelect label="Client type" name="kind" value={kind}
          options={[{ value: 'individual', label: 'Individual' }, { value: 'company', label: 'Company' }]}
          onChange={(value) => { setKind(value); setChanged(true) }} /></div>
        <Field label={kind === 'company' ? 'Company name' : 'Client name'}><input name="name" required maxLength={160} defaultValue={client?.name ?? ''} /></Field>
        <Field label="Website"><input name="website" type="url" maxLength={300} defaultValue={client?.website ?? ''} /></Field>
        <Field label="Address"><input name="address" maxLength={2000} defaultValue={client?.address ?? ''} /></Field>
        <Field label="Industry"><select name="industry" defaultValue={client?.industry ?? ''}>
          <option value="">Select industry</option>{clientIndustries.map((industry) => <option key={industry}>{industry}</option>)}
        </select></Field>
        {clientProfile.data && <Field label="Relationship lead"><select name="relationship_lead_id" defaultValue={client?.relationship_lead_id ?? ''}>
          <option value="">No relationship lead</option>
          {clientProfile.data.members.map((member) => <option value={member.id} key={member.id}>{member.name}</option>)}
        </select></Field>}
        {clientProfile.isError && <p role="alert">Could not load studio members. <button type="button" onClick={() => void clientProfile.refetch()}>Retry</button></p>}
        <Field label="Client since"><input name="client_since" type="date" defaultValue={client?.client_since ?? ''} />
          {clientProfile.data?.clientSince && !client?.client_since && <small>Defaults to {clientProfile.data.clientSince}.</small>}
        </Field>
      </>}
      {tab === 'enquiries' && <Field label="Internal notes"><textarea name="notes" rows={4} maxLength={10000} /></Field>}
    </form>
  </Drawer>
}
