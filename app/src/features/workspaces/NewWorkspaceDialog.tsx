import * as React from 'react'
import { Link, useNavigate } from 'react-router'
import { Search } from 'lucide-react'
import { toast } from 'sonner'
import { useAdminOrganizations, useCreateWorkspace, useOrgMembers } from '@/shell/orgQueries'
import { persistLastWorkspace } from '@/shell/WorkspaceSwitcher'
import { useSession } from '@/auth/SessionProvider'
import { useProfileName } from '@/auth/useProfileName'
import { profileInitials } from '@/lib/profileInitials'
import { studioLabels } from '@/features/access/peopleModel'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogBody,
} from '@/ui/dialog'
import { Badge } from '@/ui/badge'
import { Button } from '@/ui/button'
import { Input } from '@/ui/input'
import { Label } from '@/ui/label'
import { humanizeError } from '@/features/shared/errors'
import './workspace-polish.css'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated?: (id: string) => void
  organizationId?: string
}

export function NewWorkspaceDialog({ open, onOpenChange, organizationId, onCreated }: Props) {
  const orgs = useAdminOrganizations()
  const create = useCreateWorkspace()
  const navigate = useNavigate()
  const { user } = useSession()
  const profileName = useProfileName()
  const [name, setName] = React.useState('')
  const [orgId, setOrgId] = React.useState('')
  const [lead, setLead] = React.useState('')
  const [team, setTeam] = React.useState<string[]>([])
  const [search, setSearch] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const nameInput = React.useRef<HTMLInputElement>(null)
  const inFlight = React.useRef(false)
  const options = orgs.data ?? []
  const effectiveOrg = organizationId ?? (orgId || options[0]?.id)
  const members = useOrgMembers(open ? effectiveOrg : undefined)
  const activeMembers = (members.data ?? []).filter((m) => m.status === 'active')
  const self = activeMembers.find((m) => m.userId === user?.id)
  const architects = activeMembers.filter((m) => m.userId !== user?.id)
  const selfName = profileName ?? self?.name ?? user?.email
  const leadId = lead || user?.id
  const selectable = architects.filter((m) => m.userId !== leadId)
  const roster = (!lead && self ? [self, ...architects] : architects).filter((m) =>
    m.userId === leadId || `${m.name} ${m.email}`.toLowerCase().includes(search.trim().toLowerCase()),
  )
  const selectableVisible = roster.filter((m) => selectable.includes(m))
  const allVisibleSelected = selectableVisible.every((m) => team.includes(m.userId))

  React.useEffect(() => {
    if (!open) {
      setName('')
      setOrgId('')
      setLead('')
      setTeam([])
      setSearch('')
      setError(null)
      inFlight.current = false
    }
  }, [open])

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (inFlight.current || !effectiveOrg || !name.trim()) return
    inFlight.current = true
    setError(null)
    create.mutate({ name: name.trim(), organizationId: effectiveOrg, leadUserId: lead || null, memberUserIds: team }, {
      onSuccess: (workspaceId) => {
        persistLastWorkspace(workspaceId)
        toast.success('Workspace and team created')
        onOpenChange(false)
        if (onCreated) onCreated(workspaceId)
        else navigate(`/workspace/${workspaceId}/overview`)
      },
      onError: (err) => {
        inFlight.current = false
        setError(humanizeError(err))
      },
    })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!create.isPending) onOpenChange(next) }}>
      <DialogContent
        size="md"
        className="lign-warm workspace-create-dialog"
        initialFocusRef={nameInput}
        dirty={Boolean(name || orgId || lead || team.length)}
        dismissDisabled={create.isPending}
      >
        <DialogHeader>
          <DialogTitle>New workspace</DialogTitle>
          <DialogDescription>
            Give this workspace a name and choose who will lead its projects.
          </DialogDescription>
        </DialogHeader>
        <form className="modal-form" onSubmit={submit}>
          <DialogBody className="workspace-create-fields">
            {error && <p role="alert" className="text-sm text-danger">{error}</p>}
            <div className="workspace-create-field">
              <Label htmlFor="nw-name">Workspace name</Label>
              <Input
                ref={nameInput}
                id="nw-name"
                required
                maxLength={120}
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={create.isPending}
                placeholder="e.g. Residential"
              />
            </div>
            {!organizationId && options.length > 1 && (
              <div className="workspace-create-field">
                <Label htmlFor="nw-org">Studio</Label>
                <select
                  className="auth-field"
                  id="nw-org"
                  value={effectiveOrg ?? ''}
                  disabled={create.isPending}
                  onChange={(event) => {
                    setOrgId(event.target.value)
                    setLead('')
                    setTeam([])
                    setSearch('')
                  }}
                >
                  {options.map((org) => (
                    <option key={org.id} value={org.id}>{org.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div className="workspace-create-field">
              <Label htmlFor="nw-lead">Workspace lead</Label>
              <select
                className="auth-field"
                id="nw-lead"
                aria-describedby="nw-lead-help"
                value={lead}
                onChange={(event) => {
                  const nextLead = event.target.value
                  setLead(nextLead)
                  setTeam((ids) => ids.filter((id) => id !== nextLead))
                }}
                disabled={create.isPending || members.isLoading}
              >
                <option value="">{selfName ? `${selfName} (you)` : 'You'}</option>
                {architects.map((member) => (
                  <option key={member.userId} value={member.userId}>{member.name}</option>
                ))}
              </select>
              <p id="nw-lead-help" className="workspace-create-help">
                The lead oversees every project here and assigns project leads.
              </p>
            </div>
            <div className="workspace-create-field" role="group" aria-labelledby="nw-team">
              <div className="workspace-team-heading">
                <span id="nw-team">Workspace team</span>
                <span className="workspace-create-help" aria-live="polite">
                  {team.length + Number(Boolean(leadId))} selected
                </span>
                {selectable.length > 0 && (
                  <button
                    type="button"
                    disabled={create.isPending || allVisibleSelected}
                    onClick={() => setTeam((ids) => [...new Set([
                      ...ids,
                      ...selectableVisible.map((member) => member.userId),
                    ])])}
                  >
                    Select all
                  </button>
                )}
              </div>
              {activeMembers.length > 6 && (
                <div className="workspace-team-search">
                  <Search size={16} aria-hidden="true" />
                  <Input
                    type="search"
                    aria-label="Search workspace team"
                    placeholder="Search name or email"
                    value={search}
                    disabled={create.isPending}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </div>
              )}
              {members.isLoading ? (
                <p className="workspace-create-help" role="status">Loading studio team…</p>
              ) : members.isError ? (
                <p role="alert" className="text-sm text-danger">
                  Could not load the studio team. Try opening this dialog again.
                </p>
              ) : (
                <>
                  {roster.length > 0 && (
                    <div className="workspace-team-list">
                      {roster.map((member) => {
                        const isLead = member.userId === leadId
                        const isSelf = member.userId === user?.id
                        const displayName = isSelf ? selfName ?? member.name : member.name
                        return (
                          <label key={member.userId} className="workspace-team-row">
                            <input
                              type="checkbox"
                              aria-label={isSelf ? displayName + ' (you)' : displayName}
                              checked={isLead || team.includes(member.userId)}
                              disabled={isLead || create.isPending}
                              onChange={(event) => {
                                const checked = event.target.checked
                                setTeam((ids) => checked
                                  ? [...ids, member.userId]
                                  : ids.filter((id) => id !== member.userId))
                              }}
                            />
                            <span className="workspace-team-avatar" aria-hidden="true">{profileInitials(displayName)}</span>
                            <span className="workspace-team-person">
                              <span>{displayName}{isSelf && ' (you)'}</span>
                              {member.email && <small>{member.email}</small>}
                            </span>
                            <span className="workspace-team-roles">
                              <Badge>{studioLabels[member.role]}</Badge>
                              {isLead && <Badge variant="brand">Lead</Badge>}
                            </span>
                          </label>
                        )
                      })}
                    </div>
                  )}
                  {!architects.length ? (
                    <p className="workspace-create-help">
                      No other members yet. Invite people from{' '}
                      <Link className="auth-link" to={`/people?org=${effectiveOrg ?? ''}`} target="_blank" rel="noopener">
                        People
                      </Link>.
                    </p>
                  ) : search.trim() && !selectableVisible.length && (
                    <p className="workspace-create-help">No matching team members.</p>
                  )}
                </>
              )}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button data-modal-cancel type="button" variant="secondary" disabled={create.isPending} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              className="workspace-create-submit"
              type="submit"
              disabled={!name.trim() || !effectiveOrg || create.isPending}
            >
              {create.isPending ? 'Creating…' : 'Create workspace'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
