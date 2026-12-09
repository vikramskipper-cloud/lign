import { lazy, Suspense, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { Modal, DialogClose, useConfirm } from '@/ui/dialog'
import { usePeoplePermissions } from '@/features/access/peopleQueries'
import { projectLabels, type PeopleData } from '@/features/access/peopleModel'
import type { ProjectRole } from '@/features/access/queries'
import type { WorkspaceRow } from '@/shell/queries'
import { Field } from './EnquiryFields'
import { crmError, crmRpc, stages, type Client, type CrmTab } from './queries'

const Invite = lazy(() => import('@/features/access/PeopleInviteModal').then((m) => ({ default: m.PeopleInviteModal })))
type Contact = { id: string; name: string; email: string | null; phone: string | null; title: string | null; is_primary: boolean; needs_review: boolean;
  projects: { id: string; name: string; role: ProjectRole }[] }
type Relationships = {
  projects: { id: string; name: string; workspace_id: string; status: string }[]
  enquiries: { id: string; name: string; status: string }[]
  contacts: Contact[]
}

export function ClientRelationships({ client, options, openRecord }: {
  client: Client; options: WorkspaceRow[]; openRecord: (id: string, tab: CrmTab) => void
}) {
  const cache = useQueryClient()
  const confirm = useConfirm()
  const [editing, setEditing] = useState<Contact | 'new'>()
  const [inviting, setInviting] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const relationships = useQuery({
    queryKey: ['crm', 'relationships', client.id],
    queryFn: () => crmRpc<Relationships>('crm_client_details', { p_client: client.id }),
  })
  const data = relationships.data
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
  return <section className="crm-drawer-section">
    {relationships.isError && <p role="alert">Could not load linked records. <button type="button" onClick={() => void relationships.refetch()}>Retry</button></p>}
    {relationships.isPending && <p role="status">Loading linked records…</p>}
    {data && <>
      <h3>Contacts</h3>
      <button type="button" className="auth-link" onClick={() => { setError(''); setEditing('new') }}>Add contact</button>
      <ul className="crm-related">{data.contacts.map((person) => <li key={person.id}>
        <strong>{person.name}</strong>{person.is_primary && ' · Primary'}
        {person.email && <p>{person.email}</p>}
        {person.phone && <p>{person.phone}</p>}
        {person.title && <p>{person.title}</p>}
        {person.needs_review && <p>Review this contact’s client association.</p>}
        {!!person.projects.length && <p>{person.projects.map((p) => `${p.name} · ${projectLabels[p.role]}`).join(', ')}</p>}
        <button type="button" className="auth-link" onClick={() => { setError(''); setEditing(person) }}>Edit</button>{' '}
        {person.email && data.projects.length > 0 && <button type="button" className="auth-link" onClick={() => setInviting(person.email!)}>Give access to a project</button>}{' '}
        <button type="button" className="auth-link" disabled={busy || data.contacts.length <= 1 || !!person.projects.length} onClick={async () => {
          if (await confirm({ title: 'Remove contact?', description: 'This removes the contact from this client.', confirmLabel: 'Remove contact', tone: 'danger' })) {
            void change(person.id, 'remove', {})
          }
        }}>Remove</button>
      </li>)}</ul>
      {error && !editing && <p role="alert">{error}</p>}
      <h3>Projects</h3>
      {data.projects.length ? <ul className="crm-related">{data.projects.map((project) => (
        <li key={project.id}><Link className="auth-link" to={`/workspace/${project.workspace_id}/project/${project.id}/overview`}>{project.name}</Link> · {project.status}</li>
      ))}</ul> : <p>No linked projects yet.</p>}
      <h3>Enquiries</h3>
      {data.enquiries.length ? <ul className="crm-related">{data.enquiries.map((item) => (
        <li key={item.id}><button type="button" className="auth-link" onClick={() => openRecord(item.id, 'enquiries')}>{item.name}</button> · {stages.find(([id]) => id === item.status)?.[1]}</li>
      ))}</ul> : <p>No linked enquiries yet.</p>}
    </>}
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
      <Invite org={client.organization_id} data={inviteData} permissions={access.data} admin={false} externalOnly allowObserver
        initialEmail={inviting} onInvited={() => { void relationships.refetch() }} onClose={() => setInviting(undefined)} />
    </Suspense>}
    {inviting !== undefined && (access.isError || access.data && !Object.values(access.data.projects).some(Boolean)) && <p role="alert">You need project management access to send an invitation.</p>}
  </section>
}
