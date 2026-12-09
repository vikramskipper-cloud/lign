import { lazy, Suspense, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { Drawer, useConfirm } from '@/ui/dialog'
import { useWorkspaceMemberOptions } from '@/features/projects/newProject'
import { readLastWorkspace } from '@/shell/WorkspaceSwitcher'
import { ClientRelationships } from './ClientRelationships'
import { crmError, crmRpc, stages, useCrmList, type Client, type CrmTab, type Enquiry } from './queries'
import type { WorkspaceRow } from '@/shell/queries'
import { EnquiryFields, Field } from './EnquiryFields'

const NewProjectDialog = lazy(() => import('@/features/projects/NewProjectDialog').then((m) => ({ default: m.NewProjectDialog })))
const formId = 'crm-record-form'
const projectHref = (workspace: string, project: string) => `/workspace/${workspace}/project/${project}/overview`

interface CrmFile { id: string; name: string; path: string; uploader: string }
interface CrmEditorProps {
  tab: CrmTab
  org: string
  studioAdmin: boolean
  record?: Enquiry | Client
  workspace: string
  options: WorkspaceRow[]
  managed: string[]
  close: () => void
  openRecord: (id: string, tab: CrmTab) => void
}

function References({ enquiry, admin }: { enquiry: Enquiry; admin: boolean }) {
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

export function CrmEditor({ tab, org, studioAdmin, record, workspace: initial, options, managed, close, openRecord }: CrmEditorProps) {
  const enquiry = record && 'status' in record ? record : undefined
  const client = record && 'kind' in record ? record : undefined
  const [workspace, setWorkspace] = useState(record ? record.workspace_id ?? '' : initial)
  const admin = managed.includes(workspace)
  const { user } = useSession()
  const confirm = useConfirm()
  const [stage, setStage] = useState(enquiry?.status ?? 'new')
  const [clientSearch, setClientSearch] = useState('')
  const [merge, setMerge] = useState('')
  const [duplicate, setDuplicate] = useState('')
  const clientOptions = useCrmList(org, 'clients', { workspace: '', search: duplicate || clientSearch, status: '', assignee: '', due: null, page: 0, enabled: tab === 'enquiries' || studioAdmin || Boolean(duplicate) })
  const history = useQuery({
    queryKey: ['crm', 'history', enquiry?.id],
    enabled: Boolean(enquiry),
    queryFn: async () => {
      const { data, error } = await supabase.from('crm_history').select('id,event,detail,created_at').eq('enquiry_id', enquiry!.id).order('id', { ascending: false })
      if (error) throw error
      return data
    },
  })
  const convertWorkspace = [workspace, initial, readLastWorkspace(), ...managed].find((id) => id && managed.includes(id))
  const projectWorkspace = enquiry?.project_workspace_id ?? enquiry?.workspace_id
  const canDelete = studioAdmin || Boolean(enquiry?.created_by && enquiry.created_by === user?.id)

  const members = useWorkspaceMemberOptions(tab === 'enquiries' && workspace ? workspace : undefined)
  const [kind, setKind] = useState(client?.kind ?? 'individual')
  const [convert, setConvert] = useState(false)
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
    const data = { ...Object.fromEntries(form), organization_id: org }
    if (enquiry?.converted_at) Object.assign(data, { assigned_member_id: enquiry.assigned_member_id ?? '' })
    try {
      const id = await crmRpc<string>(tab === 'enquiries' ? 'crm_save_enquiry' : 'crm_save_client', {
        p_workspace: workspace || null, p_id: record?.id ?? null, p_data: data, p_expected: record?.updated_at ?? null,
      })
      await cache.invalidateQueries({ queryKey: ['crm'] })
      setChanged(false)
      toast.success(tab === 'enquiries' ? 'Enquiry saved.' : 'Client saved.')
      if (record) close()
      else openRecord(id, tab)
    } catch (error) {
      if ((error as { details?: string }).details === 'client_name') setDuplicate(String(form.get('name') ?? ''))
      setError(crmError(error, 'Could not save. Check the fields and try again.'))
    }
    finally { submitting.current = false; setBusy(false) }
  }

  async function manageRecord(action: 'delete' | 'merge') {
    if (!record || busy) return
    const label = client ? 'client' : 'enquiry'
    if (!await confirm({
      title: action === 'merge' ? 'Merge clients?' : `Delete ${label}?`,
      description: action === 'merge' ? 'Contacts, projects and enquiries move to the selected client.' : `This removes the ${label} record.`,
      confirmLabel: action === 'merge' ? 'Merge clients' : `Delete ${label}`, tone: 'danger',
    })) return
    setBusy(true)
    setError('')
    try {
      await crmRpc('crm_manage_record', { p_org: org, p_kind: label, p_id: record.id, p_action: action, p_target: merge || null })
      await cache.invalidateQueries({ queryKey: ['crm'] })
      if (action === 'merge') openRecord(merge, 'clients')
      else close()
    } catch (err) { setError(crmError(err, 'Could not update this record.')) }
    finally { setBusy(false) }
  }

  const title = enquiry?.title ?? record?.name ?? (tab === 'enquiries' ? 'New enquiry' : 'New client')
  return <>
    <Drawer open={!convert} title={title} subtitle={record ? options.find((w) => w.id === workspace)?.name : undefined}
      onClose={close} dirty={changed} dismissDisabled={busy} width={460} className="lign-warm crm-modal"
      footer={<>
        {enquiry && convertWorkspace && !changed && !enquiry.converted_at && enquiry.status !== 'lost' && (
          <button type="button" className="crm-convert" onClick={() => setConvert(true)}>Convert to project</button>
        )}
        <button type="button" data-modal-cancel onClick={close} disabled={busy}>Cancel</button>
        <button type="submit" form={formId} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </>}>
      <form id={formId} className="crm-fields" onSubmit={save} onChange={() => setChanged(true)}>
        {error && <p className="crm-error" role="alert">{error}</p>}
        {tab === 'enquiries' && !enquiry?.converted_at && <Field label="Workspace">
          <select value={workspace} onChange={(event) => setWorkspace(event.target.value)}>
            <option value="">Unassigned</option>
            {options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        </Field>}
        {duplicate && <div>
          {(clientOptions.data?.rows ?? []).filter((entry) => entry.name.toLowerCase() === duplicate.toLowerCase()).map((entry) =>
            <button type="button" className="auth-link" key={entry.id} onClick={() => openRecord(entry.id, 'clients')}>Use existing {entry.name}</button>)}
          <label><input name="allow_duplicate" value="true" type="checkbox" /> Create a separate client with this name</label>
        </div>}
        {tab === 'enquiries' ? <>
          <Field label="Enquiry title"><input name="title" required maxLength={120} defaultValue={enquiry?.title ?? ''} /></Field>
          <EnquiryFields enquiry={enquiry} />
          <div className="crm-field-pair">
            <Field label="Stage"><select name="status" value={stage} onChange={(event) => setStage(event.target.value as Enquiry['status'])} disabled={Boolean(enquiry?.converted_at)}>
              {stages.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select></Field>
            <Field label="Follow-up date"><input name="follow_up_on" type="date" defaultValue={enquiry?.follow_up_on ?? ''} disabled={Boolean(enquiry?.converted_at)} /></Field>
          </div>
          {stage === 'lost' && <Field label="Reason lost"><input name="lost_reason" required maxLength={500} defaultValue={enquiry?.lost_reason ?? ''} /></Field>}
          <Field label="Source"><select name="source" defaultValue={enquiry?.source ?? 'manual'}>
            <option value="form">Form</option><option value="manual">Manual</option><option value="referral">Referral</option><option value="other">Other</option>
          </select></Field>
          <div className="crm-field-pair">
            <Field label="Estimated value"><input name="estimated_value" type="number" min="0" step="0.01" defaultValue={enquiry?.estimated_value ?? ''} /></Field>
            <Field label="Currency"><input name="currency" maxLength={3} pattern="[A-Za-z]{3}" defaultValue={enquiry?.currency ?? ''} /></Field>
          </div>
          {!enquiry?.converted_at && <>
            <Field label="Find existing client"><input type="search" value={clientSearch} onChange={(event) => setClientSearch(event.target.value)} /></Field>
            <Field label="Client"><select name="client_id" defaultValue={enquiry?.client_id ?? ''}>
              <option value="">No client linked</option>
              {enquiry?.client_id && !clientOptions.data?.rows.some((c) => c.id === enquiry.client_id) && <option value={enquiry.client_id}>Linked client</option>}
              {clientOptions.data?.rows.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select></Field>
          </>}
          {workspace && <Field label="Assigned to"><select name="assigned_member_id" key={workspace} disabled={Boolean(enquiry?.converted_at)} defaultValue={enquiry?.assigned_member_id ?? ''}>
            <option value="">Unassigned</option>
            {members.data?.map((member) => <option key={member.memberId} value={member.memberId}>{member.name}</option>)}
            {enquiry?.assigned_member_id && !members.data?.some((member) => member.memberId === enquiry.assigned_member_id) && (
              <option value={enquiry.assigned_member_id} disabled>Previous assignee</option>
            )}
          </select></Field>}
        </> : <>
          <Field label="Client type"><select name="kind" value={kind} onChange={(event) => setKind(event.target.value as Client['kind'])}>
            <option value="individual">Individual</option><option value="company">Company</option>
          </select></Field>
          <Field label={kind === 'company' ? 'Company name' : 'Client name'}><input name="name" required maxLength={160} defaultValue={client?.name ?? ''} /></Field>
          <Field label="Website"><input name="website" type="url" maxLength={300} defaultValue={client?.website ?? ''} /></Field>
          {!client && <>
            <Field label="Primary contact name"><input name="contact_name" maxLength={120} /></Field>
            <div className="crm-field-pair">
              <Field label="Email"><input name="email" type="email" maxLength={254} /></Field>
              <Field label="Phone"><input name="phone" type="tel" maxLength={40} /></Field>
            </div>
          </>}
        </>}
        <Field label="Internal notes"><textarea name="notes" rows={4} maxLength={10000} defaultValue={record?.notes ?? ''} /></Field>
      </form>
      {enquiry?.project_id && projectWorkspace && <p><Link className="auth-link" to={projectHref(projectWorkspace, enquiry.project_id)}>Open converted project →</Link></p>}
      {enquiry?.project_id && !projectWorkspace && <p><Link className="auth-link" to={`/projects?org=${org}`}>Find converted project →</Link></p>}
      {enquiry && enquiry.workspace_id && <References enquiry={enquiry} admin={admin} />}
      {enquiry && <section className="crm-drawer-section">
        <h3>Activity</h3>
        {history.data?.map((event) => <p key={event.id}>
          {event.event === 'stage_changed' ? `Stage changed from ${stages.find(([id]) => id === event.detail.from)?.[1] ?? (event.detail.from === 'in_discussion' ? 'In Discussion' : 'Converted')} to ${stages.find(([id]) => id === event.detail.to)?.[1] ?? event.detail.to}` :
            event.event === 'converted' ? `Converted to project ${event.detail.projectName}` : 'Converted project removed'} · {new Date(event.created_at).toLocaleDateString()}
        </p>)}
      </section>}
      {client && <ClientRelationships client={client} options={options} openRecord={openRecord} />}
      {client && studioAdmin && <section className="crm-drawer-section">
        <Field label="Find client to merge into"><input type="search" value={clientSearch} onChange={(event) => setClientSearch(event.target.value)} /></Field>
        <Field label="Keep client"><select value={merge} onChange={(event) => setMerge(event.target.value)}>
          <option value="">Choose a client</option>
          {clientOptions.data?.rows.filter((entry) => entry.id !== client.id).map((entry) => <option value={entry.id} key={entry.id}>{entry.name}</option>)}
        </select></Field>
        <button type="button" className="auth-link" disabled={busy || !merge} onClick={() => void manageRecord('merge')}>Merge clients</button>
      </section>}
      {record && canDelete && <button type="button" className="auth-link" disabled={busy} onClick={() => void manageRecord('delete')}>Delete {client ? 'client' : 'enquiry'}</button>}
    </Drawer>
    {convert && enquiry && convertWorkspace && <Suspense fallback={null}>
      <NewProjectDialog open workspaceId={convertWorkspace} enquiry={enquiry} onOpenChange={setConvert} />
    </Suspense>}
  </>
}
