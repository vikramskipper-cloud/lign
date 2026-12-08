import { profileInitials } from '@/lib/profileInitials'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Search } from 'lucide-react'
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
import { useSession } from '@/auth/SessionProvider'
import { useNavigationContext } from '@/shell/navigationContext'
import { humanizeError } from '@/features/shared/errors'
import { absolute } from '@/lib/formatDate'
import {
  usePeopleDirectory,
  usePeoplePermissions,
  usePeopleAction,
} from './peopleQueries'
import {
  isTeam,
  matchesPerson,
  personProjects,
  projectLabels,
  studioLabels,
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
import { PeoplePanel } from './PeoplePanel'
import { PeopleActivity } from './PeopleActivity'
import { PeopleInviteModal } from './PeopleInviteModal'
import './people.css'
const empty = {
  team: 'No team members.',
  external: 'No clients or external reviewers yet.',
  invited: 'No pending invites. Use Invite people to add someone.',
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
  const [chosen, setChosen] = useState(''),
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
  const selected = chosen || linkedPerson
  const setSelected = (id: string) => {
    setChosen(id)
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
    search = params.get('q') ?? '',
    workspace = params.get('workspace') ?? ''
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
  const scoped = data.people.filter((p) =>
      matchesPerson(p, '', workspace, data),
    ),
    team = scoped.filter(isTeam).sort(sortTeam),
    external = scoped
      .filter(
        (p) =>
          p.externalIds.length > 0 ||
          p.projects.some((a) => a.source === 'external'),
      )
      .sort((a, b) => a.name.localeCompare(b.name))
  const invited = data.invitations.filter(
    (i) =>
      !workspace || i.workspaceId === workspace || i.scope === 'organization',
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
  const counts = {
      team: team.length,
      external: external.length,
      invited: invited.length,
    },
    person = data.people.find((p) => p.id === selected),
    pending = data.invitations.find((i) => 'invite:' + i.id === selected),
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
        if (confirm.action === 'resend')
          setReplacement(await reissuePeopleInvite(confirm.invite, org, data))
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
            + Invite people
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
              <span>{counts[id]}</span>
            </button>
          ))}
        </div>
        <div className="people-search-controls">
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
          {data.workspaces.length > 1 && (
            <select
              aria-label="Workspace"
              value={workspace}
              onChange={(e) => setParam('workspace', e.target.value)}
            >
              <option value="">All workspaces</option>
              {data.workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          )}
        </div>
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
        <section
          className="people-table-card"
          aria-label={viewTabs.find((t) => t[0] === tab)?.[1]}
        >
          <div className="people-table-scroll">
            <table className="people-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>
                    {tab === 'team'
                      ? 'Studio role'
                      : tab === 'external'
                        ? 'Project role'
                        : 'Role invited as'}
                  </th>
                  <th>{tab === 'invited' ? 'Invited by' : 'Projects'}</th>
                  <th className="people-time">
                    {tab === 'invited' ? 'Invited' : 'Last active'}
                  </th>
                  {tab === 'invited' && (
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {tab === 'invited'
                  ? invitations.map((i) => {
                      const related = data.people.find(
                          (p) => p.email === i.email,
                        ),
                        label =
                          i.scope === 'external'
                            ? (projectLabels[
                                i.role as keyof typeof projectLabels
                              ] ?? 'Project participant')
                            : (studioLabels[
                                i.role as keyof typeof studioLabels
                              ] ?? 'Member')
                      return (
                        <tr
                          key={i.id}
                          className={
                            selected === (related?.id ?? 'invite:' + i.id)
                              ? 'selected'
                              : ''
                          }
                          onClick={() =>
                            setSelected(related?.id ?? 'invite:' + i.id)
                          }
                        >
                          <td>
                            <button
                              className="people-name"
                              id={
                                'people-person-' +
                                (related?.id ?? 'invite:' + i.id)
                              }
                              onClick={() =>
                                setSelected(related?.id ?? 'invite:' + i.id)
                              }
                            >
                              <span className="people-avatar">
                                {profileInitials(related?.name ?? i.email)}
                              </span>
                              <span>
                                <strong>{related?.name ?? i.email}</strong>
                                {related?.name && <small>{i.email}</small>}
                              </span>
                            </button>
                          </td>
                          <td>
                            <span className="people-pill">{label}</span>
                            <small className="people-scope-label">
                              {i.scope === 'organization'
                                ? 'Studio'
                                : (data.workspaces.find(
                                    (w) => w.id === i.workspaceId,
                                  )?.name ?? 'Workspace')}
                            </small>
                          </td>
                          <td>{i.invitedBy ?? '—'}</td>
                          <td
                            className="people-time"
                            title={absolute(i.createdAt)}
                          >
                            {new Date(i.createdAt).toLocaleDateString(
                              undefined,
                              {
                                day: 'numeric',
                                month: 'short',
                                year: 'numeric',
                              },
                            )}
                          </td>
                          <td>
                            {canManageInvite(i) && (
                              <div
                                className="people-invite-actions"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  className="people-text"
                                  disabled={
                                    action.isPending ||
                                    (i.role === 'owner' &&
                                      i.scope === 'organization' &&
                                      !owner)
                                  }
                                  onClick={() => {
                                    setError('')
                                    setConfirm({
                                      invite: i,
                                      action: 'resend',
                                      revoked: false,
                                    })
                                  }}
                                >
                                  Resend
                                </button>
                                <button
                                  className="people-text"
                                  disabled={action.isPending}
                                  onClick={() => {
                                    setError('')
                                    setConfirm({
                                      invite: i,
                                      action: 'revoke',
                                      revoked: false,
                                    })
                                  }}
                                >
                                  Revoke
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      )
                    })
                  : rows.map((p) => {
                      const projects = personProjects(p, data.projects).filter(
                          (a) => !workspace || a.workspaceId === workspace,
                        ),
                        roles = [
                          ...new Set(
                            p.projects
                              .filter(
                                (a) =>
                                  a.source === 'external' &&
                                  (!workspace || a.workspaceId === workspace),
                              )
                              .map((a) => a.role),
                          ),
                        ]
                      return (
                        <tr
                          key={p.id}
                          className={selected === p.id ? 'selected' : ''}
                          onClick={() => setSelected(p.id)}
                        >
                          <td>
                            <button
                              className="people-name"
                              id={'people-person-' + p.id}
                              onClick={() => setSelected(p.id)}
                            >
                              <span className="people-avatar">
                                {profileInitials(p.name)}
                              </span>
                              <span>
                                <strong>{p.name}</strong>
                                <small>{p.email}</small>
                                {tab === 'external' && p.company && (
                                  <small>{p.company}</small>
                                )}
                              </span>
                            </button>
                          </td>
                          <td>
                            <div className="people-role-pills">
                              {tab === 'team' ? (
                                <span className="people-pill">
                                  {p.studioRole
                                    ? studioLabels[p.studioRole]
                                    : 'Workspace only'}
                                </span>
                              ) : roles.length ? (
                                roles.map((role) => (
                                  <span className="people-pill" key={role}>
                                    {projectLabels[role]}
                                  </span>
                                ))
                              ) : (
                                <span className="people-pill">External</span>
                              )}
                            </div>
                          </td>
                          <td>
                            {projects.length === 1
                              ? projects[0].name
                              : `${projects.length} projects`}
                          </td>
                          <td className="people-time">
                            <PeopleActivity
                              userId={p.userId}
                              workspaces={data.workspaces
                                .filter((w) => !workspace || w.id === workspace)
                                .map((w) => w.id)}
                              external={tab === 'external'}
                            />
                          </td>
                        </tr>
                      )
                    })}
              </tbody>
            </table>
          </div>
          {!(tab === 'invited' ? invitations.length : rows.length) && (
            <p className="people-empty">
              {search ? 'No people match this search.' : empty[tab]}
            </p>
          )}
        </section>
        {panelPerson && (
          <PeoplePanel
            key={panelPerson.id}
            person={panelPerson}
            data={data}
            org={org}
            admin={admin}
            owner={owner}
            userId={user?.id ?? ''}
            permissions={access}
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
          onInvited={() => setParam('tab', 'invited')}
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
                onClick={() => {
                  const link = invitationLink(replacement)
                  if (link) void navigator.clipboard?.writeText(link)
                }}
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
