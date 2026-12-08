import { profileInitials } from '@/lib/profileInitials'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { ChevronDown, MoreHorizontal, Plus, Search } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogCloseFooter,
} from '@/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu'
import { useSession } from '@/auth/SessionProvider'
import { useNavigationContext } from '@/shell/navigationContext'
import { humanizeError } from '@/features/shared/errors'
import { absolute, relative } from '@/lib/formatDate'
import {
  usePeopleDirectory,
  usePeoplePermissions,
  usePeopleAction,
  peopleRpc,
} from './peopleQueries'
import {
  assignableProjects,
  hasPersonName,
  isTeam,
  matchesPerson,
  personProjects,
  personRemovalAccess,
  projectLabels,
  studioLabels,
  studioRoleAccess,
  sortTeam,
  type PeopleTab,
  type Person,
  type PeopleInvite,
} from './peopleModel'
import {
  revokePeopleInvite,
  reissuePeopleInvite,
  invitationLink,
  type PreparedInvite,
} from './peopleInvites'
import { PeoplePanel, type PeoplePanelIntent } from './PeoplePanel'
import { PeopleActivity } from './PeopleActivity'
import { PeopleInviteModal } from './PeopleInviteModal'
import './people.css'
const empty = {
  team: 'No team members.',
  external: 'No clients or external reviewers yet.',
  invited: 'No pending invites.',
}
export function Component() {
  const scope = useNavigationContext()
  return <PeoplePage key={scope.organizationId} />
}
function PeoplePage() {
  const scope = useNavigationContext(),
    { user } = useSession(),
    [params, setParams] = useSearchParams(),
    org = scope.organizationId ?? '',
    directory = usePeopleDirectory(
      org,
      scope.workspaces,
      !scope.isLoading && !scope.isError,
    ),
    permissions = usePeoplePermissions(directory.data, org),
    action = usePeopleAction()
  const [chosen, setChosen] = useState<{ id: string; intent: PeoplePanelIntent; workspace: string } | null>(null),
    [copyable, setCopyable] = useState<Record<string, PreparedInvite>>({}),
    [inviting, setInviting] = useState(false),
    [confirm, setConfirm] = useState<{
      invite: PeopleInvite
      action: 'resend' | 'revoke'
      revoked: boolean
    } | null>(null),
    [error, setError] = useState(''),
    [replacement, setReplacement] = useState<PreparedInvite | null>(null),
    tabs = useRef<(HTMLButtonElement | null)[]>([])
  const linkedPerson = params.get('person') ?? ''
  const workspace = scope.workspaces.some((w) =>
    w.id === params.get('workspace') && w.organization_id === org && w.status === 'active',
  ) ? params.get('workspace')! : ''
  const selection = chosen?.workspace === workspace ? chosen : null
  const selected = selection?.id || linkedPerson
  const setSelected = (id: string, intent: PeoplePanelIntent = 'profile') => {
    setChosen(id ? { id, intent, workspace } : null)
    if (linkedPerson) setParams((previous) => {
      const next = new URLSearchParams(previous)
      next.delete('person')
      return next
    }, { replace: true })
  }
  const tab: PeopleTab =
      params.get('tab') === 'external'
        ? 'external'
        : params.get('tab') === 'invited'
          ? 'invited'
          : 'team',
    search = params.get('q') ?? ''
  const setParam = (key: string, value: string) =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old)
        next.set('org', org)
        if (value) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: true },
    )
  const data = directory.data,
    access = permissions.data ?? { projects: {}, workspaces: {} },
    admin = scope.isAdmin,
    owner =
      data?.people.some(
        (p) => p.userId === user?.id && p.studioRole === 'owner',
      ) ?? false
  const canInvite =
    admin ||
    Object.values(access.workspaces).some(Boolean) ||
    Object.values(access.projects).some(Boolean)
  useEffect(() => {
    if (!data || !canInvite || params.get('invite') !== '1') return
    setInviting(true)
    setParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('invite')
      return next
    }, { replace: true })
  }, [data, canInvite, params, setParams])
  if (scope.isLoading || directory.isLoading)
    return (
      <p className="people-page" role="status">
        Loading people…
      </p>
    )
  if (scope.isError || directory.isError || !data || !org)
    return (
      <div className="people-page">
        <h1>People</h1>
        <p role="alert">People unavailable. Check your access or try again.</p>
        <button
          className="people-text"
          onClick={() => {
            void directory.refetch()
            void scope.refresh()
          }}
        >
          Retry
        </button>
      </div>
    )
  const team = data.people
      .filter((p) => isTeam(p) && (!workspace || p.workspaces.some((m) => m.workspaceId === workspace)))
      .sort(sortTeam),
    external = data.people
      .filter(
        (p) =>
          p.externalIds.some((s) => !workspace || s.workspaceId === workspace) ||
          p.projects.some((a) => a.source === 'external' && (!workspace || a.workspaceId === workspace)),
      )
      .sort((a, b) => a.name.localeCompare(b.name))
  const invited = data.invitations.filter(
    (i) =>
      !workspace || i.workspaceId === workspace,
  )
  const rows = (tab === 'team' ? team : external).filter((p) =>
      matchesPerson(p, search, workspace, data),
    ),
    invitations = invited
      .filter((i) =>
        [
          i.email,
          i.invitedBy ?? '',
          ...data.projects
            .filter((p) =>
              data.people.some(
                (person) =>
                  person.email === i.email &&
                  person.projects.some((a) => a.projectId === p.id),
              ),
            )
            .map((p) => p.name),
        ]
          .join(' ')
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
      )
      .sort((a, b) => a.email.localeCompare(b.email))
  const visibleCount = tab === 'invited' ? invitations.length : rows.length
  const counts = {
      team: team.length,
      external: external.length,
      invited: invited.length,
    },
    person = data.people.find((p) => p.id === selected &&
      (!workspace || team.includes(p) || external.includes(p))),
    pending = invited.find((i) => 'invite:' + i.id === selected),
    panelPerson: Person | undefined =
      person ??
      (pending
        ? {
            id: 'invite:' + pending.id,
            userId: null,
            name: pending.email,
            email: pending.email,
            orgMemberId: null,
            studioRole: null,
            workspaces: [],
            externalIds: [],
            projects: [],
            company: null,
          }
        : undefined)
  const canManageInvite = (i: PeopleInvite) =>
    i.scope === 'organization'
      ? admin
      : Boolean(i.workspaceId && access.workspaces[i.workspaceId])
  const viewTabs: [PeopleTab, string][] = [
    ['team', 'Team'],
    ['external', 'Clients & external'],
    ['invited', 'Invited'],
  ]
  const rememberLinks = (invites: PreparedInvite[]) => {
    setCopyable((current) => {
      const next = { ...current }
      for (const invite of invites) {
        if (invite.invitationId && invite.token) next[invite.invitationId] = invite
      }
      return next
    })
  }
  const copyInvite = async (invite: PreparedInvite) => {
    try {
      const link = invitationLink(invite)
      if (!link) return
      await navigator.clipboard.writeText(link)
      toast.success('Invite link copied.')
    } catch {
      toast.error('Could not copy the invite link.')
    }
  }
  const changeStudioRole = async (person: Person, role: string) => {
    try {
      await action.mutateAsync(() => peopleRpc('change_org_member_role', {
        p_organization_member_id: person.orgMemberId,
        p_role: role,
      }))
      toast.success('Studio role updated.')
    } catch (e) {
      toast.error(humanizeError(e))
    }
  }
  const confirmAction = async () => {
    if (!confirm || action.isPending) return
    setError('')
    try {
      await action.mutateAsync(async () => {
        if (!confirm.revoked) {
          await revokePeopleInvite(confirm.invite)
          if (confirm.action === 'resend')
            setConfirm((old) => (old ? { ...old, revoked: true } : old))
        }
        if (confirm.action === 'resend') {
          const next = await reissuePeopleInvite(confirm.invite, org, data)
          rememberLinks([next])
          setReplacement(next)
        }
      })
      toast.success(
        confirm.action === 'resend'
          ? 'Replacement invitation prepared.'
          : 'Invitation revoked.',
      )
      setConfirm(null)
    } catch (e) {
      setError(humanizeError(e))
    }
  }
  return (
    <div className="lign-warm people-page">
      <header className="people-heading">
        <div>
          <h1>People</h1>
          <p>Your team and the clients you work with.</p>
        </div>
        {canInvite && (
          <button
            id="people-invite-trigger"
            className="people-primary"
            onClick={() => setInviting(true)}
          >
            <Plus size={16} aria-hidden="true" />
            Invite people
          </button>
        )}
      </header>
      <div className="people-toolbar">
        <div className="people-tabs" role="tablist" aria-label="People views">
          {viewTabs.map(([id, label], i) => (
            <button
              key={id}
              ref={(el) => {
                tabs.current[i] = el
              }}
              type="button"
              role="tab"
              aria-selected={tab === id}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => {
                setParam('tab', id)
                setSelected('')
              }}
              onKeyDown={(e) => {
                const next =
                  e.key === 'ArrowRight'
                    ? (i + 1) % 3
                    : e.key === 'ArrowLeft'
                      ? (i + 2) % 3
                      : e.key === 'Home'
                        ? 0
                        : e.key === 'End'
                          ? 2
                          : -1
                if (next < 0) return
                e.preventDefault()
                setParam('tab', viewTabs[next][0])
                setSelected('')
                tabs.current[next]?.focus()
              }}
            >
              {label}
              {counts[id] > 0 && <span>{counts[id]}</span>}
            </button>
          ))}
        </div>
        <label className="people-search">
          <Search size={16} aria-hidden="true" />
          <input
            aria-label="Search name, email or project"
            type="search"
            placeholder="Search name, email or project"
            value={search}
            onChange={(e) => setParam('q', e.target.value)}
          />
        </label>
      </div>
      {permissions.isError && (
        <p role="alert" className="people-error">
          Could not load management actions.{' '}
          <button
            className="people-text"
            onClick={() => void permissions.refetch()}
          >
            Retry
          </button>
        </p>
      )}
      <div className="people-content">
        <section className="people-list-card" aria-label={viewTabs.find((t) => t[0] === tab)?.[1]}>
          <div className="people-list-count">
            {visibleCount} {visibleCount === 1 ? 'person' : 'people'}
          </div>
          <div role="table" aria-label={viewTabs.find((t) => t[0] === tab)?.[1]}>
            <div role="row" className="people-list-grid people-list-columns">
              <span role="columnheader">{tab === 'invited' ? 'Email' : 'Name'}</span>
              <span role="columnheader">{tab === 'team' ? 'Studio role' : tab === 'external' ? 'Project role' : 'Invited as'}</span>
              <span role="columnheader">{tab === 'invited' ? 'Invited by' : 'Projects'}</span>
              <span role="columnheader" className="people-time">{tab === 'invited' ? 'Sent' : 'Last active'}</span>
              <span role="columnheader" className="sr-only">Actions</span>
            </div>
            {tab === 'invited' ? invitations.map((invite) => {
              const related = data.people.find((p) => p.email === invite.email)
              const id = related?.id ?? 'invite:' + invite.id
              const label = invite.scope === 'external'
                ? projectLabels[invite.role as keyof typeof projectLabels] ?? 'Project participant'
                : studioLabels[invite.role as keyof typeof studioLabels] ?? 'Member'
              const link = copyable[invite.id]
              const open = () => setSelected(id)
              const manage = canManageInvite(invite)
              const prompt = (kind: 'resend' | 'revoke') => {
                setError('')
                setConfirm({ invite, action: kind, revoked: false })
              }

              return (
                <div role="row" className="people-list-grid people-list-row" key={invite.id} onClick={open}>
                  <div role="cell" className="people-list-identity">
                    <button id={'people-person-' + id} type="button" className="people-name people-truncate" title={invite.email} onClick={(e) => { e.stopPropagation(); open() }}>
                      {invite.email}
                    </button>
                  </div>
                  <div className="people-list-details" role="presentation">
                    <div role="cell"><span className={invite.role === 'owner' ? 'people-pill people-pill-owner' : 'people-pill'}>{label}</span></div>
                    <div role="cell" className="people-truncate" title={invite.invitedBy ?? undefined}>{invite.invitedBy ?? '—'}</div>
                    <div role="cell" className="people-time">
                      <time dateTime={invite.createdAt} title={absolute(invite.createdAt)}>{relative(invite.createdAt)}</time>
                    </div>
                  </div>
                  <div role="cell" className="people-list-actions">
                    {manage && (
                      <PeopleActions name={invite.email}>
                        <DropdownMenuItem
                          disabled={action.isPending || (invite.role === 'owner' && invite.scope === 'organization' && !owner)}
                          onSelect={() => prompt('resend')}
                        >
                          Resend
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled={!link} onSelect={() => { if (link) void copyInvite(link) }}>
                          Copy invite link
                          {!link && <small>Resend for a fresh link</small>}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem className="people-danger" disabled={action.isPending} onSelect={() => prompt('revoke')}>Revoke</DropdownMenuItem>
                      </PeopleActions>
                    )}
                  </div>
                </div>
              )
            }) : rows.map((p) => {
              const projects = personProjects(p, data.projects).filter((project) =>
                (!workspace || project.workspaceId === workspace) &&
                (tab === 'team' || p.projects.some((a) => a.projectId === project.id && a.source === 'external')),
              )
              const externalAccess = p.projects.filter((a) => a.source === 'external' && (!workspace || a.workspaceId === workspace))
              const roles = [...new Set(externalAccess.map((a) => a.role))]
              const canEditProjects = admin && externalAccess.some((a) => access.workspaces[a.workspaceId])
              const { self, canEdit } = studioRoleAccess(p, data, admin, owner, user?.id ?? '')
              const role = p.studioRole ? studioLabels[p.studioRole] : 'Workspace only'
              const roleClass = p.studioRole === 'owner' ? 'people-pill people-pill-owner' : 'people-pill'
              const canChange = canEdit && Boolean(p.orgMemberId && p.studioRole)
              const canAssign = assignableProjects(p, data, access).length > 0
              const { removable } = personRemovalAccess(p, data, admin, owner, user?.id ?? '', access.workspaces)
              const open = (intent?: PeoplePanelIntent) => setSelected(p.id, intent)

              return (
                <div role="row" className="people-list-grid people-list-row" key={p.id} onClick={() => open()}>
                  <div role="cell" className="people-list-identity">
                    <PersonName person={p} self={self} external={tab === 'external'} onOpen={() => open()} />
                  </div>
                  <div className="people-list-details" role="presentation">
                    <div role="cell" className="people-list-role">
                      {tab === 'team' ? canChange ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button type="button" className={roleClass + ' people-inline-role'} id={'people-studio-role-' + p.id} aria-label={'Change studio role for ' + p.name} disabled={action.isPending} onClick={(e) => e.stopPropagation()}>
                              {role}<ChevronDown size={12} aria-hidden="true" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="start" className="lign-warm shell-menu people-row-menu" onClick={(e) => e.stopPropagation()}>
                            {Object.entries(studioLabels).map(([id, label]) => (
                              <DropdownMenuItem key={id} aria-current={p.studioRole === id} disabled={id === 'owner' && !owner} onSelect={() => {
                                if (p.studioRole !== id) void changeStudioRole(p, id)
                              }}>{label}</DropdownMenuItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : <span className={roleClass}>{role}</span> : roles.length ? (
                        <span className="people-pill" title={roles.map((r) => projectLabels[r]).join(', ')}>
                          {roles.length === 1 ? projectLabels[roles[0]] : 'Multiple roles'}
                        </span>
                      ) : <span className="people-pill">External</span>}
                    </div>
                    <div role="cell" className="people-list-projects people-truncate">
                      {projects.length === 1 ? <span title={projects[0].name}>{projects[0].name}</span> : projects.length > 1 ? (
                        <button type="button" className="people-project-count" onClick={(e) => { e.stopPropagation(); open(tab === 'team' ? 'projects' : 'external-projects') }}>{projects.length} projects</button>
                      ) : <span className="people-meta">No projects</span>}
                    </div>
                    <div role="cell" className="people-time">
                      <PeopleActivity userId={p.userId} workspaces={workspace ? [workspace] : data.workspaces.map((w) => w.id)} />
                    </div>
                  </div>
                  <div role="cell" className="people-list-actions">
                    <PeopleActions name={p.name}>
                      <DropdownMenuItem onSelect={() => open()}>{tab === 'team' ? 'View profile' : 'View'}</DropdownMenuItem>
                      {tab === 'team' ? (
                        <>
                          {admin && (
                            <DropdownMenuItem disabled={!canChange} onSelect={() => open('studio-role')}>Change role</DropdownMenuItem>
                          )}
                          {(admin || canAssign) && <DropdownMenuItem disabled={!canAssign} onSelect={() => open('assign')}>Add to project</DropdownMenuItem>}
                          {admin && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem className="people-danger" disabled={!removable} onSelect={() => open('remove')}>Remove from studio</DropdownMenuItem>
                            </>
                          )}
                        </>
                      ) : admin && (
                        <>
                          <DropdownMenuItem disabled={!canEditProjects} onSelect={() => open('external-role')}>Change role</DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="people-danger" disabled={!canEditProjects || self} onSelect={() => open('external-remove')}>Remove from project</DropdownMenuItem>
                        </>
                      )}
                    </PeopleActions>
                  </div>
                </div>
              )
            })}
          </div>
          {visibleCount === 0 && (
            <div className="people-empty">
              <p>{search ? 'No people match this search.' : empty[tab]}</p>
              {!search && tab === 'invited' && canInvite && (
                <button type="button" className="people-text" onClick={() => setInviting(true)}>Invite people</button>
              )}
            </div>
          )}
        </section>
        {panelPerson && (
          <PeoplePanel
            key={panelPerson.id + ':' + (selection?.intent ?? 'profile')}
            intent={selection?.intent}
            workspace={workspace}
            person={panelPerson}
            data={data}
            org={org}
            admin={admin}
            owner={owner}
            userId={user?.id ?? ''}
            permissions={access}
            onInvitePrepared={(invite) => rememberLinks([invite])}
            onClose={() => setSelected('')}
          />
        )}
      </div>
      {canInvite && inviting && (
        <PeopleInviteModal
          org={org}
          data={data}
          permissions={access}
          admin={admin}
          onClose={() => setInviting(false)}
          onInvited={(sent) => {
            rememberLinks(sent)
            setParam('tab', 'invited')
          }}
        />
      )}
      <Dialog
        open={Boolean(confirm)}
        onOpenChange={(open) => {
          if (!open && !action.isPending) setConfirm(null)
        }}
      >
        <DialogContent
          size="sm"
          confirm
          tone={confirm?.action === 'resend' ? 'default' : 'danger'}
          className="lign-warm people-dialog"
        >
          <DialogHeader>
            <DialogTitle>
              {confirm?.action === 'resend'
                ? 'Resend invitation?'
                : 'Revoke invitation?'}
            </DialogTitle>
            <DialogDescription>
              {confirm?.action === 'resend'
                ? 'This creates a replacement invitation. The previous link stops working; existing project assignments stay in place.'
                : 'The invitation link will stop working. Existing accepted access is unchanged.'}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {error && (
              <p className="people-error" role="alert">
                {error}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <button
              data-modal-cancel
              className="people-text"
              disabled={action.isPending}
              onClick={() => setConfirm(null)}
            >
              Cancel
            </button>
            <button
              data-modal-primary
              className="people-primary"
              disabled={action.isPending}
              onClick={() => void confirmAction()}
            >
              {action.isPending
                ? 'Working…'
                : confirm?.action === 'resend'
                  ? confirm.revoked
                    ? 'Retry replacement'
                    : 'Resend'
                  : 'Revoke'}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(replacement)}
        onOpenChange={(open) => {
          if (!open) setReplacement(null)
        }}
      >
        <DialogContent size="md" className="lign-warm people-dialog">
          <DialogHeader>
            <DialogTitle>Replacement invitation ready</DialogTitle>
            <DialogDescription>
              {replacement?.queued
                ? 'The replacement email is queued. You can also share the new link.'
                : 'Share the replacement link with the invitee.'}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {replacement && invitationLink(replacement) && (
              <button
                className="people-primary"
                onClick={() => void copyInvite(replacement)}
              >
                Copy link
              </button>
            )}
          </DialogBody>
          <DialogCloseFooter />
        </DialogContent>
      </Dialog>
    </div>
  )
}

function PeopleActions({ name, children }: { name: string; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="people-actions-button" aria-label={'Actions for ' + name} onClick={(e) => e.stopPropagation()}>
          <MoreHorizontal size={18} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="lign-warm shell-menu people-row-menu" onClick={(e) => e.stopPropagation()}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function PersonName({ person, self, external, onOpen }: { person: Person; self: boolean; external: boolean; onOpen: () => void }) {
  const named = hasPersonName(person)
  const colors = ['sage', 'sand', 'blue', 'rose']
  let hash = 0
  for (const letter of person.email) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0
  return (
    <button type="button" className="people-name" id={'people-person-' + person.id} onClick={(e) => { e.stopPropagation(); onOpen() }}>
      <span className="people-avatar" data-color={self ? 'lilac' : colors[hash % colors.length]} aria-hidden="true">
        {named ? profileInitials(person.name) : profileInitials(person.email).slice(0, 1)}
      </span>
      <span className="people-identity-text">
        <span className="people-name-line">
          <strong className="people-truncate" title={named ? person.name : person.email}>{named ? person.name : person.email}</strong>
          {self && <span className="people-you">You</span>}
        </span>
        <small className="people-truncate" title={named ? person.email : undefined}>{named ? person.email : 'Name not set'}</small>
        {external && person.company && <small className="people-truncate" title={person.company}>{person.company}</small>}
      </span>
    </button>
  )
}
