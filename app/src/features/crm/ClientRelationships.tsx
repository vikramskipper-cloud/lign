import { useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip'
import { absolute, projectDate } from '@/lib/formatDate'
import { supabase } from '@/lib/supabase'
import { usePortfolioProjectDetails } from '@/features/projects/portfolio'
import { Avatar, CrmSwitch, MoreActions, StagePill } from './controls'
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
import { clientStatus, domainOf, readClientProjectSnapshots, shortActivityTime, statusHints, statusNames } from './clientList'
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
  const nameInput = useRef<HTMLInputElement>(null)
  const [primary, setPrimary] = useState(false)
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
  const projectIds = data?.projects.map(({ id }) => id) ?? []
  const snapshots = useQuery({
    queryKey: ['crm', client.organization_id, 'client-project-snapshots', projectIds],
    enabled: projectIds.length > 0,
    queryFn: ({ signal }) => readClientProjectSnapshots(projectIds, signal),
  })
  const status = data && clientStatus(data.projects, data.enquiries)
  const onlyContactNeeded = data?.contacts.length === 1 && data.projects.some((project) => !['closed', 'archived'].includes(project.status))
  const since = profile.data?.clientSince
  const website = client.website && /^https?:\/\//i.test(client.website) ? client.website : null
  const websiteLink = website && <a className="auth-link" href={website} target="_blank" rel="noreferrer">{domainOf(website)}</a>
  const sinceMonth = since && new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(since))
  function editContact(next?: ClientContact | 'new') {
    setError('')
    setDuplicate(undefined)
    setPrimary(Boolean(next && next !== 'new' && next.is_primary))
    setEditing(next)
  }
  const contact = editing === 'new' ? undefined : editing
  const existingContact = duplicate?.clientId === client.id ? data?.contacts.find(({ id }) => id === duplicate.contactId) : undefined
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
            setDuplicate(match)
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
    void change(contact?.id, 'save', { ...Object.fromEntries(form), is_primary: primary, phone: normalizeContactPhone(String(form.get('phone') ?? ''), regional) })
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
        <div className="crm-client-heading-identity">
          <Avatar name={client.name} square={client.kind === 'company'} />
          <div>
            <div className="crm-client-heading-title">
              <h1>{client.name}</h1>
              {status && <Tooltip>
                <TooltipTrigger asChild><span className="crm-client-status" data-status={status} tabIndex={0}>{statusNames[status]}</span></TooltipTrigger>
                <TooltipContent>{statusHints[status]}</TooltipContent>
              </Tooltip>}
            </div>
            <div className="crm-client-meta">
              {website && <span>{websiteLink}</span>}
              {sinceMonth && <span>Client since {sinceMonth}</span>}
              {data && <span>{data.contacts.length} {data.contacts.length === 1 ? 'contact' : 'contacts'}</span>}
              {client.industry && <span>{client.industry}</span>}
            </div>
          </div>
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
          <header><h2>Projects</h2>{newProject && <button type="button" className="auth-link" onClick={newProject}>New project</button>}</header>
          {data?.projects.length ? <ul className="crm-related">{data.projects.map((project) => {
            const detail = projectDetails.data?.[project.id]
            const phase = detail?.phase
            const stage = ({ 'Requirements & references': 0, 'Design proposal': 1, 'Detailed design': 2, 'Design signed off': 2, Delivered: 3 } as Record<string, number>)[phase ?? '']
            const snapshot = snapshots.data?.get(project.id)
            const deliveredAt = snapshot?.releases[0]?.released_at
            const closed = project.status === 'closed' || snapshot?.archived_from_status === 'closed'
            const stageName = ['Brief', 'Proposal', 'Design', 'Delivery'][stage]
            const completionDate = phase === 'Delivered' ? deliveredAt : snapshot?.updated_at
            return <li className="crm-project-line" key={project.id}>
              <strong>{project.name}</strong>
              <div className="crm-project-phase">
                {phase === 'Delivered' || closed ? <>
                  <span className={phase === 'Delivered' ? 'crm-delivered-pill' : 'crm-source'}>{phase === 'Delivered' ? 'Delivered' : 'Closed'}</span>
                  {completionDate && <small>{projectDate(completionDate, { timeZone: regional?.timeZone ?? 'UTC' })}</small>}
                </> : stageName ? <>
                  <span className="crm-project-stage" aria-hidden="true">{[0, 1, 2, 3].map((step) => <i key={step} data-reached={step <= stage} />)}</span>
                  <small>{stageName}</small>
                </> : <small>—</small>}
              </div>
              {detail?.lead && !['—', 'Not assigned'].includes(detail.lead) ? <span className="crm-project-lead" title={detail.lead} aria-label={'Lead ' + detail.lead} role="img"><Avatar name={detail.lead} /></span> : <span />}
              <Link className="auth-link crm-open-link" to={'/workspace/' + project.workspace_id + '/project/' + project.id + '/overview'} aria-label={'Open ' + project.name}>Open</Link>
            </li>
          })}</ul> : data && <div className="crm-detail-body crm-client-empty">
            <p>No projects yet.</p>{newProject && <button type="button" className="auth-link" onClick={newProject}>New project for {client.name}</button>}
          </div>}
        </section>
        <section className="management-card crm-detail-card">
          <header><h2>Enquiries</h2><button type="button" className="auth-link" onClick={newEnquiry}>New enquiry</button></header>
          {data?.enquiries.length ? <ul className="crm-related">{data.enquiries.map((item) => {
            const date = dates.data?.get(item.id)
            return <li key={item.id} className="crm-enquiry-line">
              <strong>{item.name}</strong>
              <StagePill stage={item.status} /><small>{date ? projectDate(date, { timeZone: regional?.timeZone ?? 'UTC' }) : '—'}</small>
              <button type="button" className="auth-link crm-open-link" aria-label={'Open ' + item.name} onClick={() => openRecord(item.id, 'enquiries')}>Open →</button>
            </li>
          })}</ul> : data && <div className="crm-detail-body"><p>No enquiries.</p></div>}
        </section>
        <ClientTimeline client={client} contacts={data?.contacts} />
      </div>
      <div>
        <section className="management-card crm-detail-card" id="client-contacts">
          <header><h2>Contacts</h2><button type="button" className="auth-link" onClick={() => editContact('new')}>Add contact</button></header>
          <ul className="crm-related">{data?.contacts.map((person) => <li className="crm-contact-line" key={person.id}>
            <Avatar name={person.name} />
            <div className="crm-contact-info">
              <div className="crm-contact-name"><strong>{person.name}</strong>{person.is_primary && <span className="crm-primary-pill">Primary</span>}</div>
              {person.title && <small>{person.title}</small>}
              {(person.email || person.phone) && <div className="crm-contact-links">
                {person.email && <a className="auth-link" href={'mailto:' + person.email}>{person.email}</a>}
                {person.phone && <a href={'tel:' + person.phone}>{displayContactPhone(person.phone)}</a>}
              </div>}
              {!!person.projects.length && <div className="crm-access-pills">{person.projects.map((item) => <span key={item.id + item.role} className="crm-source">{item.name} · {item.role === 'delivery' ? 'Delivery recipient' : projectLabels[item.role]}</span>)}</div>}
              <small className="crm-contact-status" data-pending={person.invite_status === 'invited'}>
                {person.invite_status === 'invited' ? 'Invited · not joined yet' : person.invite_status === 'not_invited' ? 'Not invited' :
                  person.last_active_at ? <time dateTime={person.last_active_at} title={absolute(person.last_active_at)}>Last active {shortActivityTime(person.last_active_at)}</time> : 'Joined'}
              </small>
              {person.needs_review && <small className="crm-overdue">Review this contact’s client association.</small>}
            </div>
            <MoreActions label={'Actions for ' + person.name} menuClassName="crm-client-row-menu">
              <DropdownMenuItem onSelect={() => editContact(person)}>Edit</DropdownMenuItem>
              {!person.is_primary && <DropdownMenuItem disabled={busy} onSelect={() => void change(person.id, 'save', { ...person, is_primary: true })}>Make primary</DropdownMenuItem>}
              <DropdownMenuItem disabled={!person.email || !data.projects.length} onSelect={() => setInviting({ email: person.email ?? undefined })}>Give project access</DropdownMenuItem>
              <DropdownMenuItem disabled={!person.email} onSelect={async () => {
                if (!person.email) return
                try { await navigator.clipboard.writeText(person.email); toast.success('Email copied') }
                catch { toast.error('Could not copy the email.') }
              }}>Copy email</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="crm-client-delete" disabled={busy || onlyContactNeeded} onSelect={async () => {
                const projects = [...new Map(person.projects.map((item) => [item.id, item.name])).values()]
                if (await confirm({
                  title: 'Remove ' + person.name + '?',
                  description: projects.length ? 'They’ll lose access to: ' + projects.join(', ') + '.' : 'This removes the contact from this client.',
                  confirmLabel: 'Remove', tone: 'danger',
                })) void change(person.id, 'remove', {})
              }}><span>Remove…</span>{onlyContactNeeded && <small>Add another contact first.</small>}</DropdownMenuItem>
            </MoreActions>
          </li>)}</ul>
          {error && !editing && <p className="crm-detail-body crm-error" role="alert">{error}</p>}
        </section>

        <section className="management-card crm-detail-card">
          <header><h2>Details</h2><button type="button" className="auth-link" onClick={edit}>Edit</button></header>
          <dl className="crm-client-facts">
            <div><dt>Website</dt><dd>{websiteLink || '—'}</dd></div>
            <div><dt>Address</dt><dd>{client.address || '—'}</dd></div>
            <div><dt>Industry</dt><dd>{client.industry || '—'}</dd></div>
            <div><dt>Relationship lead</dt><dd>{profile.data?.leadName ? <><Avatar name={profile.data.leadName} />{profile.data.leadName}</> : '—'}</dd></div>
            <div><dt>Client since</dt><dd>{since ? projectDate(since, { timeZone: 'UTC' }) : '—'}</dd></div>
          </dl>
          {profile.isError && <p className="crm-detail-body" role="alert">Could not load client details. <button type="button" onClick={() => void profile.refetch()}>Retry</button></p>}
        </section>

      </div>
    </div>
    {editing && <Modal size="md" title={contact ? 'Edit contact' : 'Add contact'} onClose={() => editContact()}
      dismissDisabled={busy} initialFocusRef={nameInput} footer={<><DialogClose type="button">Cancel</DialogClose><button type="submit" form="crm-edit-contact" data-modal-primary disabled={busy}>{contact ? 'Save contact' : 'Add contact'}</button></>}>
      <form key={contact?.id ?? 'new'} className="crm-fields" id="crm-edit-contact" onSubmit={save} onChange={() => {
        if (error) setError('')
        if (duplicate) setDuplicate(undefined)
      }}>
        <Field label="Name"><input ref={nameInput} name="name" required maxLength={254} defaultValue={contact?.name} /></Field>
        <div className="crm-field-pair">
          <Field label="Email"><input name="email" type="email" defaultValue={contact?.email ?? ''} /></Field>
          <Field label="Phone"><input name="phone" type="tel" maxLength={40} defaultValue={contact?.phone ? displayContactPhone(contact.phone) : ''} /></Field>
        </div>
        <Field label="Role or title"><input name="title" maxLength={120} defaultValue={contact?.title ?? ''} /></Field>
        <CrmSwitch label="Primary contact" hint="The main person for this client" checked={primary} onChange={setPrimary} disabled={busy || contact?.is_primary} />
        {error && <div role="alert" className={duplicate ? 'crm-contact-warning' : 'crm-error'}><span>{error}</span>
          {existingContact && <button type="button" className="management-button" onClick={() => editContact(existingContact)}>Edit existing contact</button>}
          {duplicate && duplicate.clientId !== client.id && admin && <button type="button" className="management-button" disabled={busy}
            onClick={() => void moveContact()}>Move to this client</button>}
        </div>}
      </form>
    </Modal>}
    {inviting && <ClientProjectAccess client={client} workspaces={options} initialEmail={inviting.email} close={() => setInviting(undefined)} />}
  </>
}
