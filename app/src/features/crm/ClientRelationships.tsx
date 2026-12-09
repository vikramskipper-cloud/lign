import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Plus } from 'lucide-react'
import { DropdownMenuItem } from '@/ui/dropdown-menu'
import { absolute, projectDate, relative } from '@/lib/formatDate'
import { supabase } from '@/lib/supabase'
import { usePortfolioProjectDetails } from '@/features/projects/portfolio'
import { Avatar, MoreActions, StagePill } from './controls'
import { ClientActions } from './ClientActions'
import { ClientProjectAccess } from './ClientProjectAccess'
import { useClientProfile, useClientRelationships, type ClientContact } from './clientRelationshipsQuery'
import { toast } from 'sonner'
import { Modal, DialogClose, useConfirm } from '@/ui/dialog'
import { projectLabels } from '@/features/access/peopleModel'
import type { WorkspaceRow } from '@/shell/queries'
import { Field } from './EnquiryFields'
import { useStudioPreferences } from '@/features/organization/preferences'
import { displayContactPhone, normalizeContactPhone } from './contactPhone'
import { ClientTimeline, ClientWaiting } from './ClientActivity'
import { isOpen } from './enquiryPresentation'
import { crmError, crmRpc, type Client, type CrmTab } from './queries'

export function ClientRelationships({ client, options, openRecord, admin, edit, removed, newEnquiry, newProject, backToClients }: {
  client: Client; options: WorkspaceRow[]; openRecord: (id: string, tab: CrmTab) => void
  backToClients: string; admin: boolean; edit: () => void; removed: (replacement?: string) => void; newEnquiry: () => void; newProject?: () => void
}) {
  const cache = useQueryClient()
  const confirm = useConfirm()
  const [editing, setEditing] = useState<ClientContact | 'new'>()
  const [inviting, setInviting] = useState<{ email?: string }>()
  const [duplicate, setDuplicate] = useState<{ contactId: string; contactName: string; clientId: string | null; clientName: string | null }>()
  const profile = useClientProfile(client)
  const regional = useStudioPreferences(client.organization_id).data?.regional
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const relationships = useClientRelationships(client)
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
  const status = data && (data.projects.some((project) => ['draft', 'active', 'on_hold'].includes(project.status)) ? 'Active'
    : data.enquiries.some((enquiry) => isOpen(enquiry.status)) ? 'Prospect' : data.projects.length || data.enquiries.length ? 'Past' : 'New')
  const openProjects = data?.projects.some((project) => !['closed', 'archived'].includes(project.status))
  function editContact(next?: ClientContact | 'new') {
    setError('')
    setDuplicate(undefined)
    setEditing(next)
  }
  const contact = editing === 'new' ? undefined : editing
  async function change(id: string | undefined, action: 'save' | 'remove', values: Record<string, unknown>) {
    if (busy) return
    setBusy(true)
    setError('')
    setDuplicate(undefined)
    try {
      await crmRpc('crm_change_contact', { p_client: client.id, p_contact: id ?? null, p_data: values, p_action: action })
      await cache.invalidateQueries({ queryKey: ['crm'] })
      setEditing(undefined)
      toast.success(action === 'save' ? 'Contact saved' : 'Contact removed')
    } catch (err) {
      if (err && typeof err === 'object' && 'details' in err && typeof err.details === 'string') {
        try {
          const match = JSON.parse(err.details)
          if (match?.contactId && match?.contactName) {
            if ((match.clientId ?? null) !== client.id) setDuplicate(match)
            setError('This email belongs to ' + match.contactName + ' at ' + (match.clientName || 'this studio') + '.')
            return
          }
        } catch { /* Other database errors have no duplicate details. */ }
      }
      setError(crmError(err, 'Could not update the contact. Check the email and try again.'))
    }
    finally { setBusy(false) }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void change(contact?.id, 'save', { ...Object.fromEntries(form), phone: normalizeContactPhone(String(form.get('phone') ?? ''), regional) })
  }
  async function moveContact() {
    if (!duplicate || busy || !await confirm({
      title: 'Move ' + duplicate.contactName + ' to ' + client.name + '?',
      description: duplicate.clientName ? 'This moves the contact and removes their access to ' + duplicate.clientName + '’s projects.' : 'This adds the existing contact to this client.',
      confirmLabel: 'Move contact',
    })) return
    setBusy(true)
    try {
      await crmRpc('crm_move_client_contact', { p_client: client.id, p_contact: duplicate.contactId, p_source: duplicate.clientId ?? null })
      await cache.invalidateQueries({ queryKey: ['crm'] })
      editContact()
      toast.success('Contact moved')
    } catch (err) { setError(crmError(err, 'Could not move this contact.')) }
    finally { setBusy(false) }
  }
  return <>
    <div className="crm-client-heading">
      <nav aria-label="Breadcrumb"><Link to={backToClients}>Clients</Link> / {client.name}</nav>
      <header className="management-heading">
        <div><h1>{client.name} <span className="crm-source">{client.kind === 'company' ? 'Company' : 'Individual'}</span>{status && <span className="crm-source">{status}</span>}</h1>
          {client.website && /^https?:\/\//i.test(client.website) && <a className="auth-link" href={client.website} target="_blank" rel="noreferrer">{client.website.replace(/^https?:\/\//i, '')} ↗</a>}
        </div>
        <div className="crm-header-actions">
          {newProject && <button type="button" className="management-button management-primary" onClick={newProject}>New project</button>}
          <button type="button" className="management-button" disabled={!data?.projects.length} onClick={() => setInviting({})}>Give project access</button>
          <ClientActions client={client} admin={admin} projectCount={data?.projects.length} edit={edit} removed={removed} />
        </div>
      </header>
    </div>
    {relationships.isError && <p role="alert">Could not load linked records. <button type="button" onClick={() => void relationships.refetch()}>Retry</button></p>}
    {relationships.isPending && <p role="status">Loading linked records…</p>}
    <div className="crm-client-columns">
      <div>
        <ClientWaiting client={client} />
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
          })}</ul> : data && <div className="crm-detail-body"><p>No projects yet.</p></div>}
        </section>
        <section className="management-card crm-detail-card">
          <header><h2>Enquiries</h2><button type="button" className="auth-link" onClick={newEnquiry}>New enquiry</button></header>
          {data?.enquiries.length ? <ul className="crm-related">{data.enquiries.map((item) => <li key={item.id}>
            <button type="button" className="crm-row-name" onClick={() => openRecord(item.id, 'enquiries')}>{item.name}</button>
            <StagePill stage={item.status} /><small>{relative(dates.data?.get(item.id))}</small>
          </li>)}</ul> : data && <div className="crm-detail-body"><p>No linked enquiries yet.</p></div>}
        </section>
        <ClientTimeline client={client} />
      </div>
      <div>
        <section className="management-card crm-detail-card">
          <header><h2>Client details</h2><button type="button" className="auth-link" onClick={edit}>Edit details</button></header>
          <dl className="crm-detail-body">
            <dt>Address</dt><dd>{client.address || '—'}</dd>
            <dt>Industry</dt><dd>{client.industry || '—'}</dd>
            <dt>Relationship lead</dt><dd>{profile.data?.leadName || '—'}</dd>
            <dt>Client since</dt><dd>{profile.data?.clientSince ? projectDate(profile.data.clientSince, { timeZone: 'UTC' }) : '—'}</dd>
          </dl>
          {profile.isError && <p role="alert">Could not load client details. <button type="button" onClick={() => void profile.refetch()}>Retry</button></p>}
        </section>
        <section className="management-card crm-detail-card" id="client-contacts">
          <header><h2>Contacts</h2><button type="button" className="auth-link" onClick={() => editContact('new')}><Plus size={14} /> Add contact</button></header>
          <ul className="crm-related">{data?.contacts.map((person) => <li className="crm-contact-line" key={person.id}>
            <Avatar name={person.name} /><div><strong>{person.name}</strong>{person.is_primary && <span className="crm-source">Primary</span>}
              {person.title && <small>{person.title}</small>}
              {person.email && <a href={'mailto:' + person.email}>{person.email}</a>}
              {person.phone && <a href={'tel:' + person.phone}>{displayContactPhone(person.phone)}</a>}
              <small>{person.invite_status === 'joined' ? 'Joined' : person.invite_status === 'invited' ? 'Invited · Pending' : 'Not invited'}
                {' · '}{person.last_active_at ? <time dateTime={person.last_active_at} title={absolute(person.last_active_at)}>Active {relative(person.last_active_at)}</time> : 'No recorded activity'}</small>
              {person.needs_review && <small className="crm-overdue">Review this contact’s client association.</small>}
              {!!person.projects.length && <div className="crm-access-pills">{person.projects.map((item) => <span key={item.id + item.role} className="crm-source">{item.name} · {item.role === 'delivery' ? 'Delivery recipient' : projectLabels[item.role]}</span>)}</div>}
            </div>
            <MoreActions label={'Actions for ' + person.name}>
              <DropdownMenuItem onSelect={() => editContact(person)}>Edit</DropdownMenuItem>
              {!person.is_primary && <DropdownMenuItem disabled={busy} onSelect={() => void change(person.id, 'save', { ...person, is_primary: true })}>Make primary</DropdownMenuItem>}
              <DropdownMenuItem disabled={!person.email || !data.projects.length} onSelect={() => setInviting({ email: person.email ?? undefined })}>Give project access</DropdownMenuItem>
              <DropdownMenuItem disabled={busy} onSelect={async () => {
                if (data.contacts.length === 1 && openProjects) {
                  setError('Add another contact before removing the primary contact.')
                  return
                }
                const projects = [...new Set(person.projects.map((item) => item.name))]
                if (await confirm({
                  title: projects.length ? 'Remove ' + person.name + ' and their access to ' + projects.length + (projects.length === 1 ? ' project?' : ' projects?') : 'Remove ' + person.name + '?',
                  description: projects.length ? 'They will lose access to ' + projects.join(', ') + '.' : 'This removes the contact from this client.',
                  confirmLabel: 'Remove contact', tone: 'danger',
                })) void change(person.id, 'remove', {})
              }}>Remove</DropdownMenuItem>
            </MoreActions>
          </li>)}</ul>
          {error && !editing && <p className="crm-detail-body crm-error" role="alert">{error}</p>}
        </section>

      </div>
    </div>
    {editing && <Modal size="md" title={contact ? 'Edit contact' : 'Add contact'} onClose={() => editContact()}
      dismissDisabled={busy} footer={<><DialogClose type="button">Cancel</DialogClose><button type="submit" form="crm-edit-contact" data-modal-primary disabled={busy}>Save contact</button></>}>
      <form className="crm-fields" id="crm-edit-contact" onSubmit={save} onChange={() => {
        if (error) setError('')
        if (duplicate) setDuplicate(undefined)
      }}>
        <Field label="Name"><input name="name" required maxLength={254} defaultValue={contact?.name} /></Field>
        <Field label="Email"><input name="email" type="email" defaultValue={contact?.email ?? ''} /></Field>
        <Field label="Phone"><input name="phone" type="tel" maxLength={40} defaultValue={contact?.phone ? displayContactPhone(contact.phone) : ''} /></Field>
        <Field label="Role or title"><input name="title" maxLength={120} defaultValue={contact?.title ?? ''} /></Field>
        <label><input name="is_primary" type="checkbox" value="true" defaultChecked={contact?.is_primary} /> Primary contact</label>
        {error && <p role="alert">{error}</p>}
        {duplicate && admin && <button type="button" className="management-button" disabled={busy} onClick={() => void moveContact()}>Move to this client</button>}
      </form>
    </Modal>}
    {inviting && <ClientProjectAccess client={client} workspaces={options} initialEmail={inviting.email} close={() => setInviting(undefined)} />}
  </>
}
