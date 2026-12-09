import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { Check, ChevronDown, Lock, Search } from 'lucide-react'
import { toast } from 'sonner'
import { useAdminOrganizations, useCreateWorkspace, useOrgMembers, type OrgRole } from '@/shell/orgQueries'
import { useWorkspaces } from '@/shell/queries'
import { persistLastWorkspace } from '@/shell/WorkspaceSwitcher'
import { useSession } from '@/auth/SessionProvider'
import { useProfileName } from '@/auth/useProfileName'
import { profileInitials } from '@/lib/profileInitials'
import { hasPersonName, personAvatarTone, studioLabels } from '@/features/access/peopleModel'
import type { PreparedInvite } from '@/features/access/peopleInvites'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogBody } from '@/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip'
import { Badge } from '@/ui/badge'
import { Button } from '@/ui/button'
import { Input } from '@/ui/input'
import { Label } from '@/ui/label'
import { humanizeError } from '@/features/shared/errors'
import './workspace-polish.css'

const InvitePeople = lazy(() => import('@/features/access/PeopleInviteModal').then(({ PeopleInviteModal }) => ({ default: PeopleInviteModal })))
const emptyPermissions = { workspaces: {}, projects: {} }

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSwitch?: (id: string) => void
  organizationId?: string
}

type TeamPerson = { id: string; name: string; email: string; role?: OrgRole; invitation?: boolean }
type PendingInvite = { id: string; email: string }

function TeamAvatar({ person }: { person: TeamPerson }) {
  const initials = profileInitials(hasPersonName(person) ? person.name : person.email)
  return <span className="workspace-team-avatar" data-tone={personAvatarTone(person.email || person.name)} aria-hidden="true">
    {hasPersonName(person) ? initials : initials.slice(0, 1)}
  </span>
}

export function NewWorkspaceDialog({ open, onOpenChange, organizationId, onSwitch }: Props) {
  const orgs = useAdminOrganizations()
  const workspaces = useWorkspaces()
  const create = useCreateWorkspace()
  const navigate = useNavigate()
  const { user } = useSession()
  const profileName = useProfileName()
  const [name, setName] = useState('')
  const [nameBlurred, setNameBlurred] = useState(false)
  const [orgId, setOrgId] = useState('')
  const [lead, setLead] = useState('')
  const [team, setTeam] = useState<string[]>([])
  const [invitees, setInvitees] = useState<PendingInvite[]>([])
  const [inviting, setInviting] = useState(false)
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [serverDuplicate, setServerDuplicate] = useState(false)
  const nameInput = useRef<HTMLInputElement>(null)
  const inFlight = useRef(false)
  const options = orgs.data ?? []
  const effectiveOrg = organizationId ?? (orgId || options[0]?.id)
  const members = useOrgMembers(open ? effectiveOrg : undefined)
  const activeMembers = (members.data ?? []).filter((member) => member.status === 'active')
  const active: TeamPerson[] = activeMembers.map((member) => ({
    id: member.userId,
    name: member.userId === user?.id ? profileName ?? member.name : member.name,
    email: member.email,
    role: member.role,
  }))
  const self = active.find((member) => member.id === user?.id)
  const leadPerson = active.find((member) => member.id === lead) ?? self
  const leadId = leadPerson?.id ?? user?.id
  const pending: TeamPerson[] = invitees
    .filter((invite) => !active.some((member) => member.email === invite.email))
    .map((invite) => ({ id: invite.id, name: invite.email, email: invite.email, invitation: true }))
  const people = [...active.filter((member) => member.id !== user?.id || member.id === leadId), ...pending]
  const selected = new Set(team)
  // An invite can be accepted while this form is still open.
  for (const invite of invitees) {
    if (!selected.has(invite.id)) continue
    const accepted = active.find((member) => member.email === invite.email)
    if (accepted) selected.add(accepted.id)
  }
  const searchValue = people.length > 6 ? search.trim().toLowerCase() : ''
  const roster = people.filter((person) => person.id === leadId || `${person.name} ${person.email}`.toLowerCase().includes(searchValue))
  const selectable = people.filter((person) => person.id !== leadId)
  const allSelected = selectable.length > 0 && selectable.every(({ id }) => selected.has(id))
  const selectedCount = people.filter(({ id }) => id === leadId || selected.has(id)).length
  const trimmedName = name.trim()
  const duplicate = workspaces.data?.some((workspace) =>
    workspace.organization_id === effectiveOrg && workspace.status === 'active' &&
    workspace.name.trim().toLowerCase() === trimmedName.toLowerCase(),
  ) || serverDuplicate
  const duplicateMessage = duplicate && nameBlurred ? `A workspace called ${trimmedName} already exists` : undefined
  const validName = Boolean(trimmedName && trimmedName.length <= 40 && !duplicate)

  useEffect(() => {
    if (open) return
    setName('')
    setNameBlurred(false)
    setOrgId('')
    setLead('')
    setTeam([])
    setInvitees([])
    setInviting(false)
    setSearch('')
    setError('')
    setServerDuplicate(false)
    inFlight.current = false
  }, [open])

  const recipientName = (person: TeamPerson) => (hasPersonName(person) ? person.name : person.email) + (person.id === user?.id ? ' (you)' : '')
  const toggle = (person: TeamPerson, checked: boolean) => {
    const relevant = invitees.filter((invite) => invite.email === person.email).map((invite) => invite.id)
    setTeam((current) => checked ? [...new Set([...current, person.id])] : current.filter((id) => id !== person.id && !relevant.includes(id)))
  }
  const rememberInvitees = (invites: PreparedInvite[]) => {
    const sent = invites.flatMap(({ scope, invitationId, email }) =>
      scope === 'organization' && invitationId ? [{ id: invitationId, email }] : [],
    )
    setInvitees((current) => [...current.filter((invite) => !sent.some((next) => next.email === invite.email)), ...sent])
    setTeam((current) => [...new Set([...current, ...sent.map((invite) => invite.id)])])
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setNameBlurred(true)
    if (inFlight.current || !effectiveOrg || !validName) return
    inFlight.current = true
    setError('')
    create.mutate({
      name: trimmedName,
      organizationId: effectiveOrg,
      leadUserId: leadId === user?.id ? null : leadId,
      memberUserIds: active.filter(({ id }) => id !== leadId && selected.has(id)).map(({ id }) => id),
      invitationIds: pending.filter(({ id }) => selected.has(id)).map(({ id }) => id),
    }, {
      onSuccess: (workspaceId) => {
        onOpenChange(false)
        toast.success(`Workspace ${trimmedName} created`, {
          action: {
            label: 'Switch to it',
            onClick: () => {
              persistLastWorkspace(workspaceId)
              if (onSwitch) onSwitch(workspaceId)
              else navigate('/projects?' + new URLSearchParams({ org: effectiveOrg, workspace: workspaceId }))
            },
          },
        })
      },
      onError: (err) => {
        inFlight.current = false
        const message = humanizeError(err)
        if (/A workspace called .+ already exists/i.test(message)) {
          setServerDuplicate(true)
          nameInput.current?.focus()
        } else setError(message)
      },
    })
  }

  return <>
    <Dialog open={open} onOpenChange={(next) => { if (!create.isPending && !inviting) onOpenChange(next) }}>
      <DialogContent size="md" className="lign-warm workspace-create-dialog" initialFocusRef={nameInput}
        dirty={Boolean(name || orgId || lead || team.length)} dismissDisabled={create.isPending || inviting}>
        <DialogHeader>
          <DialogTitle>New workspace</DialogTitle>
          <DialogDescription>Name it, pick a lead and choose who works here.</DialogDescription>
        </DialogHeader>
        <form className="modal-form" onSubmit={submit}>
          <DialogBody className="workspace-create-fields">
            {error && <p role="alert" className="text-sm text-danger">{error}</p>}
            <div className="workspace-create-field">
              <Label htmlFor="nw-name">Workspace name</Label>
              <div className="workspace-create-name-row">
                <span className="workspace-create-name-tile" aria-hidden="true">{profileInitials(trimmedName).slice(0, 1)}</span>
                <Input ref={nameInput} id="nw-name" required maxLength={40} autoComplete="off"
                  value={name} disabled={create.isPending} placeholder="e.g. Residential"
                  aria-invalid={Boolean(duplicateMessage)} aria-describedby={duplicateMessage ? 'nw-name-error' : undefined}
                  onBlur={() => setNameBlurred(true)}
                  onChange={(event) => {
                    setName(event.target.value)
                    setNameBlurred(false)
                    setServerDuplicate(false)
                  }} />
              </div>
              {duplicateMessage && <p id="nw-name-error" className="workspace-create-name-error" role="alert">{duplicateMessage}</p>}
            </div>
            {!organizationId && options.length > 1 && (
              <div className="workspace-create-field">
                <Label htmlFor="nw-org">Studio</Label>
                <select className="auth-field" id="nw-org" value={effectiveOrg ?? ''} disabled={create.isPending}
                  onChange={(event) => {
                    setOrgId(event.target.value)
                    setLead('')
                    setTeam([])
                    setInvitees([])
                    setSearch('')
                    setServerDuplicate(false)
                  }}>
                  {options.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
                </select>
              </div>
            )}
            <div className="workspace-create-field">
              <Label htmlFor="nw-lead" id="nw-lead-label">Lead</Label>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" id="nw-lead" className="workspace-lead-trigger" aria-labelledby="nw-lead-label nw-lead-value"
                    aria-describedby="nw-lead-help" disabled={create.isPending || members.isLoading || !active.length}>
                    {leadPerson && <TeamAvatar person={leadPerson} />}
                    <span id="nw-lead-value">{leadPerson ? recipientName(leadPerson) : 'You'}</span>
                    <ChevronDown size={16} aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="lign-warm shell-menu workspace-lead-menu">
                  <DropdownMenuRadioGroup value={leadId} onValueChange={(id) => setLead(id === user?.id ? '' : id)}>
                    {[...(self ? [self] : []), ...active.filter((member) => member.id !== user?.id)].map((person) =>
                      <DropdownMenuRadioItem key={person.id} value={person.id}>
                        <TeamAvatar person={person} /><span className="workspace-lead-option-name">{recipientName(person)}</span>
                        {person.id === leadId && <Check size={16} className="shell-menu-check" aria-hidden="true" />}
                      </DropdownMenuRadioItem>
                    )}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <p id="nw-lead-help" className="workspace-create-help">Oversees every project here and assigns project leads.</p>
            </div>
            <div className="workspace-create-field" role="group" aria-labelledby="nw-team">
              <div className="workspace-team-heading">
                <span id="nw-team">Team</span>
                <span className="workspace-create-help" aria-live="polite">{selectedCount} selected</span>
                {selectable.length > 0 && <button type="button" disabled={create.isPending}
                  onClick={() => setTeam(allSelected ? [] : selectable.map(({ id }) => id))}>
                  {allSelected ? 'Clear' : 'Select all'}
                </button>}
              </div>
              {people.length > 6 && <div className="workspace-team-search">
                <Search size={16} aria-hidden="true" />
                <Input type="search" aria-label="Search workspace team" placeholder="Search name or email"
                  value={search} disabled={create.isPending} onChange={(event) => setSearch(event.target.value)} />
              </div>}
              {members.isLoading ? <p className="workspace-create-help" role="status">Loading studio team…</p> :
                members.isError ? <p role="alert" className="text-sm text-danger">Could not load the studio team. Try opening this dialog again.</p> :
                  <div className="workspace-team-list">
                    {roster.map((person) => {
                      const locked = person.id === leadId
                      const name = recipientName(person)
                      const details = <>
                        <TeamAvatar person={person} />
                        <span className="workspace-team-person">
                          <span title={name}>{name}</span>
                          <small title={hasPersonName(person) ? person.email : undefined}>{hasPersonName(person) ? person.email : 'Name not set'}</small>
                        </span>
                        {locked ? <Badge variant="brand">Lead</Badge> : person.role && person.role !== 'member' ? <Badge>{studioLabels[person.role]}</Badge> : null}
                      </>
                      return locked ? (
                        <div className="workspace-team-row" data-lead key={person.id}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="workspace-team-lock" tabIndex={0} aria-label="The lead is always included"><Lock size={16} aria-hidden="true" /></span>
                            </TooltipTrigger>
                            <TooltipContent>The lead is always included</TooltipContent>
                          </Tooltip>
                          {details}
                        </div>
                      ) : (
                        <label className="workspace-team-row" key={person.id} title={person.invitation ? 'Invitation pending until accepted' : undefined}>
                          <input type="checkbox" aria-label={name} checked={selected.has(person.id)} disabled={create.isPending}
                            onChange={(event) => toggle(person, event.target.checked)} />
                          {details}
                        </label>
                      )
                    })}
                    {!roster.length && <p className="workspace-team-empty workspace-create-help">{searchValue ? 'No matching team members.' : 'No team members yet.'}</p>}
                  </div>
              }
              <p className="workspace-create-help">Owners and admins can see every workspace. Others only see workspaces they’re added to.</p>
              <button type="button" className="workspace-team-invite" id="workspace-team-invite" disabled={!effectiveOrg || create.isPending || members.isLoading}
                onClick={() => setInviting(true)}>Invite someone new</button>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button data-modal-cancel type="button" variant="secondary" disabled={create.isPending} onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button data-modal-primary className="workspace-create-submit" type="submit" disabled={!validName || !effectiveOrg || create.isPending}>
              {create.isPending ? 'Creating…' : 'Create workspace'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    {open && inviting && effectiveOrg && <Suspense fallback={null}>
      <InvitePeople org={effectiveOrg} admin teamOnly
        data={{
          projects: [], workspaces: [], invitations: [],
          people: activeMembers.map((member) => ({
            id: member.userId, userId: member.userId, orgMemberId: member.memberId, name: member.name,
            email: member.email, studioRole: member.role, workspaces: [], projects: [], externalIds: [], company: null,
          })),
        }}
        permissions={emptyPermissions} returnFocusId="workspace-team-invite"
        onInvited={rememberInvitees} onViewInvited={() => onOpenChange(false)} onClose={() => setInviting(false)} />
    </Suspense>}
  </>
}
