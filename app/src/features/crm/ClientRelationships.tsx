import { lazy, Suspense, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Plus } from 'lucide-react'
import { DropdownMenuItem } from '@/ui/dropdown-menu'
import { relative } from '@/lib/formatDate'
import { supabase } from '@/lib/supabase'
import { usePortfolioProjectDetails } from '@/features/projects/portfolio'
import { InvitePicker } from '@/features/access/InvitePicker'
import { Avatar, MoreActions, StagePill } from './controls'
import { ClientActions } from './Clients'
import type { ClientProject } from './clientList'
import { toast } from 'sonner'
import { Modal, DialogClose, useConfirm } from '@/ui/dialog'
import { usePeoplePermissions } from '@/features/access/peopleQueries'
import { projectLabels, type PeopleData } from '@/features/access/peopleModel'
import type { ProjectRole } from '@/features/access/queries'
import type { WorkspaceRow } from '@/shell/queries'
import { Field } from './EnquiryFields'
import { crmError, crmRpc, type Client, type CrmTab, type Stage } from './queries'

const Invite = lazy(() => import('@/features/access/PeopleInviteModal').then((m) => ({ default: m.PeopleInviteModal })))
type Contact = { id: string; name: string; email: string | null; phone: string | null; title: string | null; is_primary: boolean; needs_review: boolean;
  projects: { id: string; name: string; role: ProjectRole }[] }
type Relationships = {
  projects: ClientProject[]
  enquiries: { id: string; name: string; status: Stage }[]
  contacts: Contact[]
}

export function ClientRelationships({ client, options, openRecord, admin, edit, removed, newEnquiry, newProject }: {
  client: Client; options: WorkspaceRow[]; openRecord: (id: string, tab: CrmTab) => void
  admin: boolean; edit: () => void; removed: (replacement?: string) => void; newEnquiry: () => void; newProject?: () => void
}) {
  const cache = useQueryClient()
  const confirm = useConfirm()
  const [editing, setEditing] = useState<Contact | 'new'>()
  const [inviting, setInviting] = useState<string>()
  const [pickContact, setPickContact] = useState(false)
  const [picked, setPicked] = useState('')
  const [draftNotes, setDraftNotes] = useState<string>()
  const [savingNotes, setSavingNotes] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const relationships = useQuery({
    queryKey: ['crm', client.organization_id, 'relationships', client.id],
    queryFn: () => crmRpc<Relationships>('crm_client_details', { p_client: client.id }),
  })
  const data = relationships.data
  const projectDetails = usePortfolioProjectDetails(client.organization_id, data?.projects.map((project) => project.id) ?? [])
  const dates = useQuery({
    queryKey: ['crm', client.organization_id, 'client-enquiry-dates', client.id],
    enabled: Boolean(data?.enquiries.length),
    queryFn: async () => {
      const { data, error } = await supabase.from('crm_enquiries').select('id,created_at').eq('client_id', client.id)
      if (error) throw error
      return new Map(data.map((item) => [item.id, item.created_at]))
    },
  })
  async function saveNotes() {
    if (draftNotes === undefined || draftNotes === client.notes || savingNotes) return
    setSavingNotes(true)
    try {
      await crmRpc('crm_save_client', { p_workspace: client.workspace_id, p_id: client.id, p_expected: client.updated_at, p_data: { ...client, notes: draftNotes } })
      await cache.invalidateQueries({ queryKey: ['crm'] })
      setDraftNotes(undefined)
    } catch (error) { toast.error(crmError(error, 'Could not save client notes.')) }
    finally { setSavingNotes(false) }
  }
  const inviteData: PeopleData | undefined = data && {
    projects: data.projects.map((p) => ({ id: p.id, name: p.name, workspaceId: p.workspace_id, clientEmail: null, clientCompany: null })),
    people: [], invitations: [], workspaces: options,
  }
  const access = usePeoplePermissions(inviting !== undefined ? inviteData : undefined, client.organization_id)
  const contact = editing === 'new' ? undefined : editing
  async function change(id: string | undefined, action: 'save' | 'remove', values: Record<string, unknown>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await crmRpc('crm_change_contact', { p_client: client.id, p_contact: id ?? null, p_data: values, p_action: action })
      await cache.invalidateQueries({ queryKey: ['crm'] })
      setEditing(undefined)
      toast.success(action === 'save' ? 'Contact saved' : 'Contact removed')
    } catch (err) { setError(crmError(err, 'Could not update the contact. Check the email and try again.')) }
    finally { setBusy(false) }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void change(contact?.id, 'save', Object.fromEntries(form))
  }
  const base = '/crm/clients?org=' + client.organization_id
  return <>
    <div className="crm-client-heading">
      <nav aria-label="Breadcrumb"><Link to={base}>Clients</Link> / {client.name}</nav>
      <header className="management-heading">
        <div><h1>{client.name} <span className="crm-source">{client.kind === 'company' ? 'Company' : 'Individual'}</span></h1>
          {client.website && /^https?:\/\//i.test(client.website) && <a className="auth-link" href={client.website} target="_blank" rel="noreferrer">{client.website.replace(/^https?:\/\//i, '')} ↗</a>}
        </div>
        <div className="crm-header-actions">
          <button type="button" className="management-button" disabled={!data?.projects.length} onClick={() => { setPicked(''); setPickContact(true) }}>Give project access</button>
          <ClientActions client={client} admin={admin} locked={data ? data.projects.length > 0 : undefined} edit={edit} removed={removed} />
        </div>
      </header>
    </div>
    {relationships.isError && <p role="alert">Could not load linked records. <button type="button" onClick={() => void relationships.refetch()}>Retry</button></p>}
    {relationships.isPending && <p role="status">Loading linked records…</p>}
    <div className="crm-client-columns">
      <div>
        <section className="management-card crm-detail-card">
          <header><h2>Projects</h2></header>
          {data?.projects.length ? <ul className="crm-related">{data.projects.map((project) => {
            const phase = projectDetails.data?.[project.id]?.phase
            const stage = ['Requirements & references', 'Design proposal', 'Detailed design', 'Design signed off', 'Delivered'].indexOf(phase ?? '')
            const label = ({ active: 'Active', on_hold: 'On hold', closed: 'Closed', archived: 'Archived' } as Record<string, string>)[project.status] ?? 'Project'
            return <li className="crm-project-line" key={project.id}><strong>{project.name}</strong>
              {stage >= 0 && <span className="crm-project-stage" aria-label={phase}>{[0, 1, 2, 3].map((step) => <i key={step} data-reached={step <= stage} />)}</span>}
              <span className="crm-source">{label}</span>
              <Link className="auth-link" to={'/workspace/' + project.workspace_id + '/project/' + project.id + '/overview'} aria-label={'Open ' + project.name}>Open →</Link>
            </li>
          })}</ul> : data && <div className="crm-detail-body"><p>No projects yet.</p>
            {newProject && <button type="button" className="management-button" onClick={newProject}>New project for {client.name}</button>}
          </div>}
        </section>
        <section className="management-card crm-detail-card">
          <header><h2>Enquiries</h2><button type="button" className="auth-link" onClick={newEnquiry}>New enquiry</button></header>
          {data?.enquiries.length ? <ul className="crm-related">{data.enquiries.map((item) => <li key={item.id}>
            <button type="button" className="crm-row-name" onClick={() => openRecord(item.id, 'enquiries')}>{item.name}</button>
            <StagePill stage={item.status} /><small>{relative(dates.data?.get(item.id))}</small>
          </li>)}</ul> : data && <div className="crm-detail-body"><p>No linked enquiries yet.</p></div>}
        </section>
      </div>
      <div>
        <section className="management-card crm-detail-card">
          <header><h2>Contacts</h2><button type="button" className="auth-link" onClick={() => { setError(''); setEditing('new') }}><Plus size={14} /> Add contact</button></header>
          <ul className="crm-related">{data?.contacts.map((person) => <li className="crm-contact-line" key={person.id}>
            <Avatar name={person.name} /><div><strong>{person.name}</strong>{person.is_primary && <span className="crm-source">Primary</span>}
              {person.title && <small>{person.title}</small>}
              {person.email && <a href={'mailto:' + person.email}>{person.email}</a>}
              {person.phone && <a href={'tel:' + person.phone}>{person.phone}</a>}
              {person.needs_review && <small className="crm-overdue">Review this contact’s client association.</small>}
              {!!person.projects.length && <div className="crm-access-pills">{person.projects.map((item) => <span key={item.id + item.role} className="crm-source">{item.name} · {projectLabels[item.role]}</span>)}</div>}
            </div>
            <MoreActions label={'Actions for ' + person.name}>
              <DropdownMenuItem onSelect={() => { setError(''); setEditing(person) }}>Edit</DropdownMenuItem>
              {!person.is_primary && <DropdownMenuItem disabled={busy} onSelect={() => void change(person.id, 'save', { ...person, is_primary: true })}>Make primary</DropdownMenuItem>}
              <DropdownMenuItem disabled={!person.email || !data.projects.length} onSelect={() => setInviting(person.email!)}>Give project access</DropdownMenuItem>
              <DropdownMenuItem disabled={busy || data.contacts.length <= 1 || !!person.projects.length} onSelect={async () => {
                if (await confirm({ title: 'Remove contact?', description: 'This removes the contact from this client.', confirmLabel: 'Remove contact', tone: 'danger' })) void change(person.id, 'remove', {})
              }}>Remove</DropdownMenuItem>
            </MoreActions>
          </li>)}</ul>
          {error && !editing && <p className="crm-detail-body crm-error" role="alert">{error}</p>}
        </section>
        <section className="management-card crm-detail-card">
          <header><h2>Notes</h2></header><div className="crm-detail-body"><textarea className="crm-notes" aria-label="Client notes" rows={4} maxLength={10000}
            placeholder="Add an internal note…" value={draftNotes ?? client.notes} readOnly={savingNotes} onChange={(event) => setDraftNotes(event.target.value)} onBlur={() => void saveNotes()} /></div>
        </section>
      </div>
    </div>
    {pickContact && <Modal size="sm" title="Give project access" onClose={() => setPickContact(false)}
      footer={<><DialogClose type="button">Cancel</DialogClose><button type="button" data-modal-primary onClick={() => {
        setPickContact(false); setInviting(picked)
      }}>{picked ? 'Continue' : 'Use a new email'}</button></>}>
      <InvitePicker label="Contact" value={picked} disabled={false}
        choices={(data?.contacts ?? []).flatMap((person) => person.email ? [{ id: person.email, name: person.name, context: person.email }] : [])} onChange={setPicked} />
    </Modal>}
    {editing && <Modal size="md" title={contact ? 'Edit contact' : 'Add contact'} onClose={() => setEditing(undefined)}
      dismissDisabled={busy} footer={<><DialogClose type="button">Cancel</DialogClose><button type="submit" form="crm-edit-contact" data-modal-primary disabled={busy}>Save contact</button></>}>
      <form className="crm-fields" id="crm-edit-contact" onSubmit={save}>
        <Field label="Name"><input name="name" required maxLength={254} defaultValue={contact?.name} /></Field>
        <Field label="Email"><input name="email" type="email" defaultValue={contact?.email ?? ''} /></Field>
        <Field label="Phone"><input name="phone" type="tel" maxLength={40} defaultValue={contact?.phone ?? ''} /></Field>
        <Field label="Role or title"><input name="title" maxLength={120} defaultValue={contact?.title ?? ''} /></Field>
        <label><input name="is_primary" type="checkbox" value="true" defaultChecked={contact?.is_primary} /> Primary contact</label>
        {error && <p role="alert">{error}</p>}
      </form>
    </Modal>}
    {inviting !== undefined && inviteData && access.data && <Suspense fallback={null}>
      <Invite org={client.organization_id} data={inviteData} permissions={access.data} admin={false} externalOnly
        initialEmail={inviting} onInvited={() => { void relationships.refetch() }} onClose={() => setInviting(undefined)} />
    </Suspense>}
    {inviting !== undefined && (access.isError || access.data && !Object.values(access.data.projects).some(Boolean)) && <p role="alert">You need project management access to send an invitation.</p>}
  </>
}
