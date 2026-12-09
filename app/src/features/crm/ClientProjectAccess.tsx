import { useRef, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { DialogClose, Modal } from '@/ui/dialog'
import { InvitePicker } from '@/features/access/InvitePicker'
import type { PeopleData } from '@/features/access/peopleModel'
import { usePeoplePermissions } from '@/features/access/peopleQueries'
import type { WorkspaceRow } from '@/shell/queries'
import { useClientRelationships } from './clientRelationshipsQuery'
import { Field } from './EnquiryFields'
import { Plus } from 'lucide-react'
import { EMAIL_RE } from '@/features/projects/newProject'
import { Avatar, CrmSwitch } from './controls'
import { crmError, crmRpc, type Client } from './queries'

const formId = 'crm-client-project-access'
const addContact = 'new'
const roles = [
  { value: 'approver', label: 'Approver', description: 'Reviews and approves or requests changes.' },
  { value: 'reviewer', label: 'Reviewer', description: 'Can view and comment, but not approve.' },
] as const

export function ClientProjectAccess({ client, workspaces, initialEmail, close }: {
  client: Client; workspaces: WorkspaceRow[]; initialEmail?: string; close: () => void
}) {
  const cache = useQueryClient()
  const [contactChoice, setContact] = useState<string>()
  const [projectChoice, setProject] = useState('')
  const [roleChoice, setRole] = useState<'approver' | 'reviewer'>()
  const [includeCompleted, setIncludeCompleted] = useState(false)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submitting = useRef(false)
  const relationships = useClientRelationships(client)
  const data = relationships.data
  const people: PeopleData | undefined = data && {
    projects: data.projects.map((project) => ({
      id: project.id, name: project.name, workspaceId: project.workspace_id, clientEmail: null, clientCompany: null,
    })),
    people: [], invitations: [], workspaces,
  }
  const permissions = usePeoplePermissions(people, client.organization_id)
  const eligible = data?.projects.filter((project) => permissions.data?.projects[project.id] && project.status !== 'archived') ?? []
  const projects = eligible.filter((project) => project.status !== 'closed' || includeCompleted)
  const projectId = projects.some((project) => project.id === projectChoice) ? projectChoice : projects.length === 1 ? projects[0].id : ''
  const choices = data?.contacts ?? []
  const contactId = contactChoice ?? choices.find((contact) => contact.email === initialEmail)?.id ?? ''
  const existingRole = choices.find((contact) => contact.id === contactId)?.projects.find((project) => project.id === projectId)?.role
  const role = roleChoice ?? (existingRole === 'reviewer' || existingRole === 'approver' ? existingRole : undefined)
  const canSubmit = Boolean(projectId && role && (contactId === addContact ? EMAIL_RE.test(email.trim())
    : choices.some((contact) => contact.id === contactId && contact.email)))

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current || !canSubmit) return
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      const result = await crmRpc<{ invited: boolean; roleChanged: boolean }>('crm_grant_client_project_access', {
        p_client: client.id, p_project: projectId, p_contact: contactId === addContact ? null : contactId,
        p_name: contactId === addContact ? name : null, p_email: contactId === addContact ? email : null,
        p_role: role, p_include_completed: includeCompleted,
      })
      void cache.invalidateQueries({ queryKey: ['crm'] })
      void cache.invalidateQueries({ queryKey: ['people'] })
      toast.success(result.invited ? 'Invitation queued' : result.roleChanged ? 'Project role updated' : 'Project access saved')
      close()
    } catch (failure) {
      setError(crmError(failure, 'Could not give project access.'))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  const failed = relationships.isError || permissions.isError
  const loading = relationships.isPending || Boolean(data && permissions.isPending)
  return <Modal size="md" title="Give project access" onClose={close} dirty={Boolean(email || name)} dismissDisabled={busy}
    footer={<><DialogClose type="button">Cancel</DialogClose>
      <button type="submit" form={formId} data-modal-primary disabled={busy || !canSubmit}>
        {busy ? 'Saving…' : 'Give access'}
      </button></>}>
    {failed ? <p role="alert">Could not load project access. <button type="button" className="auth-link" onClick={() => {
      void relationships.refetch()
      if (data) void permissions.refetch()
    }}>Retry</button></p>
      : loading ? <p role="status">Loading project access…</p>
      : !eligible.length ? <p>No linked projects are available for you to manage.</p>
      : <form className="crm-fields" id={formId} onSubmit={save}>
        <InvitePicker label="Who" searchLabel="Search contacts" placeholder="Choose a contact" value={contactId} disabled={busy}
          choices={[...choices.map((contact) => ({
            id: contact.id, name: contact.name, context: contact.email ?? 'Email required for project access',
            icon: <Avatar name={contact.name} />, disabled: !contact.email,
          })), { id: addContact, name: 'Invite a new person', icon: <Plus size={16} aria-hidden="true" /> }]}
          onChange={(value) => { setContact(value); setRole(undefined) }} />
        {contactId === addContact && <div className="crm-field-pair">
          <Field label="Name (optional)"><input maxLength={254} value={name} onChange={(event) => setName(event.target.value)} /></Field>
          <Field label="Email"><input type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} /></Field>
        </div>}
        <InvitePicker label="Project" value={projectId} disabled={busy}
          choices={projects.map((project) => ({ id: project.id, name: project.name, context: workspaces.find((workspace) => workspace.id === project.workspace_id)?.name ?? '' }))}
          onChange={(value) => { setProject(value); setRole(undefined) }} />
        {eligible.some((project) => project.status === 'closed') && <CrmSwitch label="Include completed" checked={includeCompleted} disabled={busy}
          onChange={(value) => { setIncludeCompleted(value); setRole(undefined) }} />}
        <fieldset className="crm-access-roles" disabled={busy}>
          <legend>Role</legend>
          {roles.map((option) => <label key={option.value}>
            <input type="radio" name="role" value={option.value} checked={role === option.value} onChange={() => setRole(option.value)} />
            <span><strong>{option.label}</strong><small>{option.description}</small></span>
          </label>)}
        </fieldset>
        {error && <p role="alert">{error}</p>}
      </form>}
  </Modal>
}
