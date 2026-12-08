import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { MoreHorizontal } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogBody,
  DialogFooter,
} from '@/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu'
import { useOrgMembers } from '@/shell/orgQueries'
import { useWorkspacePeople } from '@/features/access/queries'
import { WORKSPACE_ROLE_LABELS } from '@/features/access/roleLabels'
import { planningRpc } from '@/features/planning/queries'
import { humanizeError } from '@/features/shared/errors'
import { WorkspaceGuide } from '@/features/workspaces/WorkspaceGuide'
import { profileInitials } from '@/lib/profileInitials'
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/avatar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip'
import {
  useWorkspaceSettings,
  useWorkspaceDirectoryMembers,
  useRefreshWorkspaceSettings,
  type SettingsWorkspace,
} from './workspaceSettings'
const NewWorkspaceDialog = lazy(() =>
  import('@/features/workspaces/NewWorkspaceDialog').then((m) => ({
    default: m.NewWorkspaceDialog,
  })),
)
export default function WorkspacesSettings({
  orgId,
  creating,
  onCreatingChange,
}: {
  orgId: string
  creating: boolean
  onCreatingChange: (open: boolean) => void
}) {
  const query = useWorkspaceSettings(orgId),
    refresh = useRefreshWorkspaceSettings(),
    [params, setParams] = useSearchParams(),
    [search, setSearch] = useState(''),
    [guide, setGuide] = useState(false),
    createAfterGuide = useRef(false),
    [settingDefault, setSettingDefault] = useState(false),
    [defaultError, setDefaultError] = useState(''),
    [archive, setArchive] = useState<SettingsWorkspace | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const directoryMembers = useWorkspaceDirectoryMembers(query.data?.workspaces.map((w) => w.id) ?? [])
  const selected = query.data?.workspaces.find(
    (w) => w.id === params.get('workspace'),
  )
  const open = (id: string, focus = 'general') =>
    setParams((old) => {
      const next = new URLSearchParams(old)
      next.set('workspace', id)
      next.set('focus', focus)
      return next
    })
  const close = () =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old)
        next.delete('workspace')
        next.delete('focus')
        return next
      },
      { replace: true },
    )
  if (query.isLoading) return <p role="status">Loading workspaces…</p>
  if (query.isError || !query.data)
    return (
      <p role="alert">
        Could not load workspace settings.{' '}
        <button
          className="management-text-button"
          onClick={() => void query.refetch()}
        >
          Retry
        </button>
      </p>
    )
  const data = query.data,
    rows = data.workspaces.filter((w) =>
      w.name
        .toLowerCase()
        .includes(
          (data.workspaces.length > 8 ? search : '').trim().toLowerCase(),
        ),
    )
  async function setDefault(w: SettingsWorkspace) {
    if (settingDefault) return
    setDefaultError('')
    if (!w.leadUserId) {
      open(w.id, 'default')
      return
    }
    setSettingDefault(true)
    try {
      await planningRpc('save_workspace_settings', {
        p_workspace_id: w.id,
        p_expected_updated_at: w.updatedAt,
        p_name: w.name,
        p_lead_user_id: w.leadUserId,
        p_make_default: true,
      })
      await refresh()
    } catch (e) {
      setDefaultError(humanizeError(e))
      await query.refetch()
    } finally {
      setSettingDefault(false)
    }
  }

  return (
    <div className="workspace-settings-directory">
      <div className="workspace-settings-list-card">
        <div className="workspace-directory-header">
          <span>{data.workspaces.length} {data.workspaces.length === 1 ? 'workspace' : 'workspaces'}</span>
          {data.workspaces.length > 8 && (
            <label>
              <span className="sr-only">Search workspaces</span>
              <input
                type="search"
                placeholder="Search workspaces"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
          )}
        </div>
        <div role="table" aria-label="Workspace settings">
          <div role="row" className="workspace-settings-list-grid workspace-directory-columns">
            <span role="columnheader">Workspace</span>
            <span role="columnheader">Lead</span>
            <span role="columnheader">Projects</span>
            <span role="columnheader">Members</span>
            <span role="columnheader" className="sr-only">Actions</span>
          </div>
          {rows.map((w) => {
            const isDefault = data.defaultWorkspaceId === w.id
            const people = directoryMembers.data?.get(w.id) ?? []
            const lead = people.find((person) => person.id === w.leadUserId)
            const projectLabel = w.projects ? `${w.projects} ${w.projects === 1 ? 'project' : 'projects'}` : 'No projects'
            const peoplePath = `/people?org=${orgId}&workspace=${w.id}`
            const projectCount = w.projects > 0
              ? <Link to={`/projects?org=${orgId}&workspace=${w.id}`}>{projectLabel}</Link>
              : <span>{projectLabel}</span>
            const memberLabel = `${w.members} ${w.members === 1 ? 'member' : 'members'}`
            const more = w.members - Math.min(4, people.length)

            return (
              <div role="row" className="workspace-settings-list-grid workspace-directory-row" key={w.id}>
                <div role="cell" className="workspace-directory-name">
                  <button type="button" className="workspace-name-button" onClick={() => open(w.id)} title={w.name}>
                    <span className="workspace-directory-initial" aria-hidden="true">{profileInitials(w.name).slice(0, 1)}</span>
                    <span className="workspace-directory-truncate">{w.name}</span>
                  </button>
                  {isDefault && <span className="default-workspace-pill">Default</span>}
                </div>
                <div role="cell" className="workspace-directory-lead">
                  {w.lead && <WorkspaceAvatar name={w.lead} avatarUrl={lead?.avatarUrl} />}
                  <span className="workspace-directory-truncate" title={w.lead ?? undefined}>{w.lead ?? 'Not assigned'}</span>
                </div>
                <div role="cell" className="workspace-directory-projects">{projectCount}</div>
                <div role="cell" className="workspace-directory-members">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Link className="workspace-directory-roster" to={peoplePath} aria-label={`Manage members for ${w.name}, ${memberLabel}`}>
                        {people.length ? (
                          <>
                            {people.slice(0, 4).map(({ id, name, avatarUrl }) => (
                              <WorkspaceAvatar key={id} name={name} avatarUrl={avatarUrl} />
                            ))}
                            {more > 0 && <span className="workspace-directory-more">+{more}</span>}
                          </>
                        ) : <span>{w.members ? memberLabel : 'No members'}</span>}
                      </Link>
                    </TooltipTrigger>
                    {people.length > 0 && (
                      <TooltipContent className="workspace-directory-tooltip">
                        {people.map((person) => person.name).join(', ')}
                      </TooltipContent>
                    )}
                  </Tooltip>
                </div>
                <div role="cell" className="workspace-directory-compact">
                  <span>Lead {w.lead ?? 'not assigned'}</span>
                  <span aria-hidden="true"> · </span>
                  {projectCount}
                  <span aria-hidden="true"> · </span>
                  <Link to={peoplePath} aria-label={`Manage members for ${w.name}, ${memberLabel}`}>{memberLabel}</Link>
                </div>
                <div role="cell" className="workspace-directory-actions">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button className="workspace-actions-button" aria-label="Workspace actions" title={`Actions for ${w.name}`}>
                        <MoreHorizontal size={18} aria-hidden="true" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="lign-warm shell-menu workspace-directory-menu">
                      <DropdownMenuItem disabled>
                        Created {new Date(w.createdAt).toLocaleDateString(undefined, {
                          year: 'numeric',
                          month: 'short',
                          day: 'numeric',
                        })}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => open(w.id, 'name')}>Rename</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => open(w.id, 'lead')}>Change lead</DropdownMenuItem>
                      <DropdownMenuItem asChild><Link to={peoplePath}>Manage members</Link></DropdownMenuItem>
                      <DropdownMenuItem disabled={isDefault || settingDefault} onSelect={() => void setDefault(w)}>
                        Set as default
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        aria-label="Archive"
                        aria-describedby={isDefault ? `archive-hint-${w.id}` : undefined}
                        className="workspace-directory-archive"
                        disabled={isDefault}
                        onSelect={() => {
                          setArchive(w)
                          setError('')
                        }}
                      >
                        Archive
                        {isDefault && <small id={`archive-hint-${w.id}`}>Set another default first</small>}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            )
          })}
        </div>
        {!rows.length && (
          <p className="workspace-directory-empty">
            {search
              ? 'No workspaces match your search.'
              : 'No workspaces yet. Add your first workspace to group projects.'}
          </p>
        )}
      </div>
      {defaultError && <p role="alert" className="workspace-directory-error">{defaultError}</p>}
      {data.workspaces.length === 1 && data.workspaces[0].id === data.defaultWorkspaceId && (
        <p className="workspace-directory-help">
          Most studios start with one workspace. Add another when separate teams or leads run their own projects.{' '}
          <button type="button" className="management-text-button" onClick={() => setGuide(true)}>How workspaces work</button>
        </p>
      )}
      {guide && (
        <WorkspaceGuide
          onClose={() => setGuide(false)}
          onPrimary={() => {
            createAfterGuide.current = true
            setGuide(false)
          }}
          onCloseAutoFocus={() => {
            if (!createAfterGuide.current) return
            createAfterGuide.current = false
            onCreatingChange(true)
          }}
        />
      )}
      {selected && (
        <WorkspaceEditor
          key={selected.id}
          orgId={orgId}
          workspace={selected}
          isDefault={data.defaultWorkspaceId === selected.id}
          focus={params.get('focus') ?? 'general'}
          onClose={close}
          onSaved={refresh}
        />
      )}
      <Dialog
        open={Boolean(archive)}
        onOpenChange={(v) => {
          if (!v && !busy) setArchive(null)
        }}
      >
        <DialogContent size="sm" confirm tone="danger" className="lign-warm">
          <DialogHeader>
            <DialogTitle>Archive workspace?</DialogTitle>
            <DialogDescription>
              {archive?.name} will leave active workspace and project lists. Its
              projects and access history stay stored.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>{error && <p role="alert">{error}</p>}</DialogBody>
          <DialogFooter>
            <button
              data-modal-cancel
              className="management-button"
              disabled={busy}
              onClick={() => setArchive(null)}
            >
              Cancel
            </button>
            <button
              data-modal-primary
              className="management-button"
              disabled={busy || archive?.id === data.defaultWorkspaceId}
              onClick={async () => {
                if (!archive || busy) return
                setBusy(true)
                setError('')
                try {
                  await planningRpc('archive_workspace_from_settings', {
                    p_workspace_id: archive.id,
                    p_expected_updated_at: archive.updatedAt,
                    p_confirm: true,
                  })
                  setArchive(null)
                  await refresh()
                } catch (e) {
                  setError(humanizeError(e))
                  await query.refetch()
                } finally {
                  setBusy(false)
                }
              }}
            >
              {busy ? 'Archiving…' : 'Archive workspace'}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {creating && (
        <Suspense fallback={null}>
          <NewWorkspaceDialog
            organizationId={orgId}
            open={creating}
            onOpenChange={onCreatingChange}
            onCreated={(id) => {
              void refresh().then(() => open(id))
            }}
          />
        </Suspense>
      )}
    </div>
  )
}

function WorkspaceAvatar({ name, avatarUrl }: { name: string; avatarUrl?: string | null }) {
  return (
    <Avatar className="workspace-directory-avatar" aria-hidden="true">
      {avatarUrl && <AvatarImage src={avatarUrl} alt="" />}
      <AvatarFallback>{profileInitials(name)}</AvatarFallback>
    </Avatar>
  )
}

function WorkspaceEditor({
  orgId,
  workspace: w,
  isDefault,
  focus,
  onClose,
  onSaved,
}: {
  orgId: string
  workspace: SettingsWorkspace
  isDefault: boolean
  focus: string
  onClose: () => void
  onSaved: () => Promise<unknown>
}) {
  const team = useWorkspacePeople(w.id),
    [newMember, setNewMember] = useState(''),
    members = useOrgMembers(orgId),
    [name, setName] = useState(w.name),
    [lead, setLead] = useState(w.leadUserId ?? ''),
    [makeDefault, setMakeDefault] = useState(isDefault || focus === 'default'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [loaded] = useState(w.updatedAt)
  const stale = w.updatedAt !== loaded
  useEffect(() => {
    if (focus === 'name' || focus === 'lead')
      window.setTimeout(
        () =>
          document
            .getElementById(
              focus === 'name'
                ? 'workspace-editor-name'
                : 'workspace-editor-lead',
            )
            ?.focus(),
        0,
      )
  }, [focus])
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) onClose()
      }}
    >
      <DialogContent placement="drawer" className="lign-warm">
        <DialogHeader>
          <DialogTitle>Workspace settings</DialogTitle>
          <DialogDescription>
            {w.name} · Name, lead, members and defaults.
          </DialogDescription>
        </DialogHeader>
        <form
          className="modal-form"

          onSubmit={async (e) => {
            e.preventDefault()
            if (busy || stale) return
            setBusy(true)
            setError('')
            try {
              await planningRpc('save_workspace_settings', {
                p_workspace_id: w.id,
                p_expected_updated_at: loaded,
                p_name: name,
                p_lead_user_id: lead || null,
                p_make_default: makeDefault,
              })
              await onSaved()
              onClose()
            } catch (e) {
              setError(humanizeError(e))
              await onSaved()
            } finally {
              setBusy(false)
            }
          }}
        >
          <DialogBody className="workspace-editor">
            <label htmlFor="workspace-editor-name">
              Name
              <input
                id="workspace-editor-name"
                maxLength={120}
                value={name}
                disabled={busy}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label htmlFor="workspace-editor-lead">
              Lead
              <select
                id="workspace-editor-lead"
                aria-label="Workspace lead"
                value={lead}
                disabled={busy || members.isLoading || members.isError}
                onChange={(e) => setLead(e.target.value)}
              >
                <option value="">Choose a lead</option>
                {members.data
                  ?.filter((m) => m.status === 'active')
                  .map((m) => (
                    <option value={m.userId} key={m.memberId}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </label>
            {members.isError && (
              <p role="alert">
                Could not load members.{' '}
                <button
                  type="button"
                  className="management-text-button"
                  onClick={() => void members.refetch()}
                >
                  Retry
                </button>
              </p>
            )}
            <section
              className="workspace-member-list"
              aria-label="Workspace members"
            >
              <h3>
                Members (
                {team.data?.members.filter((m) => m.status === 'active').length ??
                  w.members}
                )
              </h3>
              {team.isLoading ? (
                <p role="status">Loading members…</p>
              ) : team.isError ? (
                <p role="alert">
                  Could not load members.{' '}
                  <button
                    type="button"
                    className="management-text-button"
                    onClick={() => void team.refetch()}
                  >
                    Retry
                  </button>
                </p>
              ) : (
                <ul>
                  {team.data?.members
                    .filter((m) => m.status === 'active')
                    .map((m) => (
                      <li key={m.id}>
                        <span>{m.displayName}</span>
                        <span>{WORKSPACE_ROLE_LABELS[m.role]}</span>
                      </li>
                    ))}
                </ul>
              )}
              <label>
                New workspace member
                <select
                  aria-label="New workspace member"
                  value={newMember}
                  disabled={busy || team.isLoading || team.isError}
                  onChange={(e) => setNewMember(e.target.value)}
                >
                  <option value="">Choose an organisation member</option>
                  {members.data
                    ?.filter(
                      (m) =>
                        m.status === 'active' &&
                        !team.data?.members.some(
                          (t) => t.profileId === m.userId && t.status === 'active',
                        ),
                    )
                    .map((m) => (
                      <option key={m.memberId} value={m.userId}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </label>
              <button
                type="button"
                className="management-button"
                disabled={busy || !newMember || team.isError}
                onClick={async () => {
                  if (busy || !newMember) return
                  setBusy(true)
                  setError('')
                  try {
                    await planningRpc('assign_workspace_architect', {
                      p_workspace_id: w.id,
                      p_user_id: newMember,
                      p_role: 'member',
                    })
                    setNewMember('')
                    await onSaved()
                    await team.refetch()
                  } catch (e) {
                    setError(humanizeError(e))
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                Add member
              </button>
              <p>Changing the lead does not remove anyone from the team.</p>
            </section>
            <Link
              className="workspace-editor-link"
              to={`/people?org=${orgId}&workspace=${w.id}`}
              onClick={onClose}
            >
              Manage members
            </Link>
            <label className="workspace-default-control">
              <input
                type="checkbox"
                checked={isDefault || makeDefault}
                disabled={busy || isDefault}
                onChange={(e) => setMakeDefault(e.target.checked)}
              />
              <span>Default workspace</span>
            </label>
            <p>
              {isDefault
                ? 'Choose another workspace as default before archiving this one.'
                : 'Use this as the organisation’s default workspace.'}
            </p>
            {stale && (
              <p role="alert">
                This workspace changed. Close and reopen settings to load the latest
                version.
              </p>
            )}
            {error && <p role="alert">{error}</p>}
          </DialogBody>
          <DialogFooter>
            <button
              data-modal-cancel
              type="button"
              className="management-button"
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              data-modal-primary
              className="management-button management-primary"
              disabled={busy || stale || !name.trim() || !lead || members.isError}
            >
              {busy ? 'Saving…' : 'Save changes'}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
