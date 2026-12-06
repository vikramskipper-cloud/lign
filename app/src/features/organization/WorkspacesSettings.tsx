import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { MoreHorizontal, Plus } from 'lucide-react'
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
import {
  useWorkspaceSettings,
  useRefreshWorkspaceSettings,
  type SettingsWorkspace,
} from './workspaceSettings'
const NewWorkspaceDialog = lazy(() =>
  import('@/features/workspaces/NewWorkspaceDialog').then((m) => ({
    default: m.NewWorkspaceDialog,
  })),
)
export default function WorkspacesSettings({ orgId }: { orgId: string }) {
  const query = useWorkspaceSettings(orgId),
    refresh = useRefreshWorkspaceSettings(),
    [params, setParams] = useSearchParams(),
    [search, setSearch] = useState(''),
    [creating, setCreating] = useState(false),
    [archive, setArchive] = useState<SettingsWorkspace | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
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
  return (
    <>
      <div className="management-section-heading">
        <div>
          <h2>Workspaces</h2>
          <p>
            Group projects by studio, team or client. Each workspace has its own
            lead and members.
          </p>
        </div>
        <button className="management-button" onClick={() => setCreating(true)}>
          <Plus size={16} aria-hidden="true" />
          New workspace
        </button>
      </div>
      {data.workspaces.length > 8 && (
        <label className="project-search">
          <span className="sr-only">Search workspaces</span>
          <input
            type="search"
            aria-label="Search workspaces"
            placeholder="Search workspaces"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      )}
      <div className="management-card">
        <div
          className="management-table-scroll"
          role="region"
          aria-label="Workspace settings"
          tabIndex={0}
        >
          <table className="management-table">
            <thead>
              <tr>
                <th scope="col">Workspace</th>
                <th scope="col">Lead</th>
                <th scope="col">Projects</th>
                <th scope="col">Members</th>
                <th scope="col">Created</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <tr key={w.id}>
                  <td>
                    <button
                      className="workspace-name-button"
                      onClick={() => open(w.id)}
                    >
                      {w.name}
                    </button>
                    {data.defaultWorkspaceId === w.id && (
                      <span className="default-workspace-pill">Default</span>
                    )}
                  </td>
                  <td>{w.lead ?? 'Not assigned'}</td>
                  <td>
                    <Link to={`/projects?org=${orgId}&workspace=${w.id}`}>
                      {w.projects} {w.projects === 1 ? 'project' : 'projects'}
                    </Link>
                  </td>
                  <td>{w.members}</td>
                  <td>
                    <time dateTime={w.createdAt}>
                      {new Date(w.createdAt).toLocaleDateString(undefined, {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                      })}
                    </time>
                  </td>
                  <td>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          className="workspace-actions-button"
                          aria-label="Workspace actions"
                          title={`Actions for ${w.name}`}
                        >
                          <MoreHorizontal size={18} aria-hidden="true" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        className="lign-warm management-popover"
                      >
                        <DropdownMenuItem onSelect={() => open(w.id, 'name')}>
                          Rename
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => open(w.id, 'lead')}>
                          Change lead
                        </DropdownMenuItem>
                        <DropdownMenuItem asChild>
                          <Link to={`/people?org=${orgId}&workspace=${w.id}`}>
                            Manage members
                          </Link>
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => open(w.id)}>
                          Workspace settings
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          disabled={data.defaultWorkspaceId === w.id}
                          onSelect={() => {
                            setArchive(w)
                            setError('')
                          }}
                        >
                          Archive
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && (
          <p className="management-empty">
            {search
              ? 'No workspaces match your search.'
              : 'No workspaces yet. Add your first workspace to group projects.'}
          </p>
        )}
      </div>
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
              projects and access history stay stored. It will leave active project
              and workspace lists.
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
        <Suspense fallback={<p role="status">Loading workspace form…</p>}>
          <NewWorkspaceDialog
            organizationId={orgId}
            open={creating}
            onOpenChange={setCreating}
            onCreated={(id) => {
              void refresh().then(() => open(id))
            }}
          />
        </Suspense>
      )}
    </>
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
    [makeDefault, setMakeDefault] = useState(isDefault),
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
      <DialogContent size="md" className="lign-warm">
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
