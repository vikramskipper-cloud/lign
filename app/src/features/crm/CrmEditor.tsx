import { lazy, Suspense, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { Drawer } from '@/ui/dialog'
import { useWorkspaceMemberOptions } from '@/features/projects/newProject'
import { crmError, crmRpc, stages, type Client, type CrmTab, type Enquiry } from './queries'
import type { WorkspaceRow } from '@/shell/queries'
import { EnquiryFields, Field } from './EnquiryFields'

const NewProjectDialog = lazy(() => import('@/features/projects/NewProjectDialog').then((m) => ({ default: m.NewProjectDialog })))
const formId = 'crm-record-form'
const projectHref = (workspace: string, project: string) => `/workspace/${workspace}/project/${project}/overview`

interface CrmFile { id: string; name: string; path: string; uploader: string }
interface LinkedProject { id: string; workspace_id: string; name: string; status: string }
interface CrmEditorProps {
  tab: CrmTab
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

function ClientRelationships({ client, openRecord }: { client: Client; openRecord: CrmEditorProps['openRecord'] }) {
  const { user } = useSession()
  const relationships = useQuery({
    queryKey: ['crm', user?.id, 'relationships', client.id],
    queryFn: async () => {
      const [projects, enquiries] = await Promise.all([
        crmRpc<LinkedProject[]>('crm_related_projects', { p_client: client.id }),
        supabase.from('crm_enquiries').select('id,name').eq('client_id', client.id).order('updated_at', { ascending: false }),
      ])
      if (enquiries.error) throw enquiries.error
      return { projects, enquiries: enquiries.data }
    },
  })
  return <section className="crm-drawer-section">
    {relationships.isError && <p role="alert">Could not load linked records. <button type="button" onClick={() => void relationships.refetch()}>Retry</button></p>}
    {relationships.isPending && <p role="status">Loading linked records…</p>}
    {relationships.data && <>
      <h3>Projects</h3>
      {relationships.data.projects.length ? <ul className="crm-related">{relationships.data.projects.map((project) => (
        <li key={project.id}><Link className="auth-link" to={projectHref(project.workspace_id, project.id)}>{project.name}</Link></li>
      ))}</ul> : <p>No linked projects yet.</p>}
      <h3>Enquiries</h3>
      {relationships.data.enquiries.length ? <ul className="crm-related">{relationships.data.enquiries.map((item) => (
        <li key={item.id}><button type="button" className="auth-link" onClick={() => openRecord(item.id, 'enquiries')}>{item.name}</button></li>
      ))}</ul> : <p>No linked enquiries yet.</p>}
    </>}
  </section>
}

export function CrmEditor({ tab, record, workspace: initial, options, managed, close, openRecord }: CrmEditorProps) {
  const enquiry = record && 'status' in record ? record : undefined
  const client = record && 'kind' in record ? record : undefined
  const [workspace, setWorkspace] = useState(record?.workspace_id ?? initial)
  const admin = managed.includes(workspace)
  const members = useWorkspaceMemberOptions(tab === 'enquiries' && admin ? workspace : undefined)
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
    const data = Object.fromEntries(new FormData(event.currentTarget))
    try {
      const id = await crmRpc<string>(tab === 'enquiries' ? 'crm_save_enquiry' : 'crm_save_client', {
        p_workspace: workspace, p_id: record?.id ?? null, p_data: data, p_expected: record?.updated_at ?? null,
      })
      await cache.invalidateQueries({ queryKey: ['crm'] })
      setChanged(false)
      toast.success(tab === 'enquiries' ? 'Enquiry saved.' : 'Client saved.')
      if (record) close()
      else openRecord(id, tab)
    } catch (error) { setError(crmError(error, 'Could not save. Check the fields and try again.')) }
    finally { submitting.current = false; setBusy(false) }
  }

  const title = record?.name ?? (tab === 'enquiries' ? 'New enquiry' : 'New client')
  return <>
    <Drawer open={!convert} title={title} subtitle={record ? options.find((w) => w.id === workspace)?.name : undefined}
      onClose={close} dirty={changed} dismissDisabled={busy} width={460} className="lign-warm crm-modal"
      footer={<>
        {enquiry && admin && !changed && !['converted', 'lost'].includes(enquiry.status) && (
          <button type="button" className="crm-convert" onClick={() => setConvert(true)}>Convert to project</button>
        )}
        <button type="button" data-modal-cancel onClick={close} disabled={busy}>Cancel</button>
        <button type="submit" form={formId} disabled={busy || !workspace}>{busy ? 'Saving…' : 'Save'}</button>
      </>}>
      <form id={formId} className="crm-fields" onSubmit={save} onChange={() => setChanged(true)}>
        {error && <p className="crm-error" role="alert">{error}</p>}
        {!record && <Field label="Workspace">
          <select required value={workspace} onChange={(event) => setWorkspace(event.target.value)}>
            <option value="" disabled>Choose a workspace</option>
            {options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        </Field>}
        {tab === 'enquiries' ? <>
          <EnquiryFields enquiry={enquiry} />
          <div className="crm-field-pair">
            <Field label="Stage"><select name="status" defaultValue={enquiry?.status ?? 'new'} disabled={enquiry?.status === 'converted'}>
              {stages.filter(([value]) => value !== 'converted' || enquiry?.status === 'converted').map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select></Field>
            <Field label="Follow-up date"><input name="follow_up_on" type="date" defaultValue={enquiry?.follow_up_on ?? ''} disabled={enquiry?.status === 'converted'} /></Field>
          </div>
          <Field label="Source"><input name="source" maxLength={80} defaultValue={enquiry?.source ?? 'Manual'} /></Field>
          {admin && <Field label="Assigned to"><select name="assigned_member_id" key={workspace} defaultValue={enquiry?.assigned_member_id ?? ''}>
            <option value="">Unassigned</option>
            {members.data?.map((member) => <option key={member.memberId} value={member.memberId}>{member.name}</option>)}
            {enquiry?.assigned_member_id && !members.data?.some((member) => member.memberId === enquiry.assigned_member_id) && (
              <option value={enquiry.assigned_member_id} disabled>Previous assignee</option>
            )}
          </select></Field>}
        </> : <>
          <Field label="Client type"><select name="kind" value={kind} onChange={(event) => setKind(event.target.value as Client['kind'])}>
            <option value="individual">Individual</option><option value="business">Business</option>
          </select></Field>
          <Field label={kind === 'business' ? 'Business name' : 'Client name'}><input name="name" required maxLength={160} defaultValue={client?.name ?? ''} /></Field>
          {kind === 'business' && <Field label="Contact name"><input name="contact_name" maxLength={120} defaultValue={client?.contact_name ?? ''} /></Field>}
          <div className="crm-field-pair">
            <Field label="Email"><input name="email" type="email" maxLength={254} defaultValue={client?.email ?? ''} /></Field>
            <Field label="Phone"><input name="phone" type="tel" maxLength={40} defaultValue={client?.phone ?? ''} /></Field>
          </div>
        </>}
        <Field label="Internal notes"><textarea name="notes" rows={4} maxLength={10000} defaultValue={record?.notes ?? ''} /></Field>
      </form>
      {enquiry?.project_id && <p><Link className="auth-link" to={projectHref(enquiry.workspace_id, enquiry.project_id)}>Open converted project →</Link></p>}
      {enquiry && <References enquiry={enquiry} admin={admin} />}
      {client && <ClientRelationships client={client} openRecord={openRecord} />}
    </Drawer>
    {convert && enquiry && <Suspense fallback={null}>
      <NewProjectDialog open workspaceId={workspace} enquiry={enquiry} onOpenChange={setConvert} />
    </Suspense>}
  </>
}
