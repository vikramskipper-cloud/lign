import { lazy, Suspense, useState } from 'react'
import { DialogClose, Modal } from '@/ui/dialog'
import { InvitePicker } from '@/features/access/InvitePicker'
import type { PeopleData } from '@/features/access/peopleModel'
import { usePeoplePermissions } from '@/features/access/peopleQueries'
import type { WorkspaceRow } from '@/shell/queries'
import { CreateClientModal } from './CreateClientModal'
import { useClientRelationships } from './clientRelationshipsQuery'
import type { Client } from './queries'

const Invite = lazy(() => import('@/features/access/PeopleInviteModal').then((module) => ({ default: module.PeopleInviteModal })))

export function ClientProjectAccess({ client, workspaces, initialEmail, close }: {
  client: Client; workspaces: WorkspaceRow[]; initialEmail?: string; close: () => void
}) {
  const [picked, setPicked] = useState('')
  const [email, setEmail] = useState(initialEmail)
  const [addContact, setAddContact] = useState(false)
  const relationships = useClientRelationships(client)
  const data = relationships.data
  const people: PeopleData | undefined = data && {
    projects: data.projects.map((project) => ({
      id: project.id, name: project.name, workspaceId: project.workspace_id, clientEmail: null, clientCompany: null,
    })),
    people: [], invitations: [], workspaces,
  }
  const permissions = usePeoplePermissions(people, client.organization_id)
  const canInvite = permissions.data && Object.values(permissions.data.projects).some(Boolean)

  if (addContact) {
    return <CreateClientModal org={client.organization_id} origin={{ kind: 'access', client }}
      onClose={() => setAddContact(false)} onContact={(savedEmail) => { setAddContact(false); setEmail(savedEmail) }} />
  }

  if (email !== undefined && people && permissions.data && canInvite) {
    return <Suspense fallback={<Modal size="sm" title="Give project access" onClose={close}><p role="status">Loading invitation…</p></Modal>}>
      <Invite org={client.organization_id} data={people} permissions={permissions.data} admin={false} externalOnly
        initialEmail={email} onInvited={() => { void relationships.refetch() }} onClose={close} />
    </Suspense>
  }

  return <Modal size="sm" title="Give project access" onClose={close}
    footer={<><DialogClose type="button">Cancel</DialogClose>
      {email === undefined && canInvite && <button type="button" data-modal-primary onClick={() => { if (picked) setEmail(picked); else setAddContact(true) }}>
        {picked ? 'Continue' : 'Add a contact'}
      </button>}
    </>}>
    {relationships.isError || permissions.isError
      ? <p role="alert">Could not load project access. <button type="button" className="auth-link" onClick={() => {
        void relationships.refetch()
        if (people) void permissions.refetch()
      }}>Retry</button></p>
      : relationships.isSuccess && !data ? <p role="alert">This client is unavailable.</p>
      : relationships.isPending || permissions.isPending ? <p role="status">Loading project access…</p>
      : !canInvite ? <p role="alert">You need project management access to send an invitation.</p>
      : <><InvitePicker label="Contact" value={picked} disabled={false}
          choices={(data?.contacts ?? []).flatMap((contact) => contact.email ? [{ id: contact.email, name: contact.name, context: contact.email }] : [])}
          onChange={setPicked} />
          {picked && <button type="button" className="auth-link" onClick={() => setAddContact(true)}>Add a contact</button>}
        </>}
  </Modal>
}
