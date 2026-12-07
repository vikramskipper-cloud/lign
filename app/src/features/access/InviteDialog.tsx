import * as React from 'react'
import { Check, Copy, Link2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogBody,
} from '@/ui/dialog'
import { Button } from '@/ui/button'
import { Input } from '@/ui/input'
import { Label } from '@/ui/label'
import { FormRow } from '@/ui/form-row'
import { absolute, relative } from '@/lib/formatDate'
import { WORKSPACE_ROLE_LABELS, PROJECT_ROLE_LABELS } from './roleLabels'
import { PROJECT_ROLES, WORKSPACE_ROLES } from './queries'
import type { ProjectRole, WorkspaceRole } from './queries'
import { inviteUrl, useInviteMember, useInviteStakeholder, type InviteResult } from './mutations'

const InviteParticipantFields = React.lazy(() => import('./InviteParticipantFields').then(m => ({default:m.InviteParticipantFields})))

type Mode = 'member' | 'stakeholder'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  mode: Mode
  /** Required for stakeholders: they see nothing without project scope. */
  projectId?: string
  projectName?: string
  allowedWorkspaceRoles?: WorkspaceRole[]
  allowedProjectRoles?: readonly ProjectRole[]
}

/**
 * Invite flow, copy-link delivery.
 *
 * Invitations queue email after creation. Copy-link delivery remains available
 * while the email sender is pending, and the token is shown only on creation.
 */
export function InviteDialog({
  open,
  onOpenChange,
  workspaceId,
  mode,
  projectId,
  projectName,
  allowedWorkspaceRoles = WORKSPACE_ROLES,
  allowedProjectRoles = PROJECT_ROLES,
}: Props) {
  const [email, setEmail] = React.useState('')
  const [displayName, setDisplayName] = React.useState('')
  const [professionalLabel, setProfessionalLabel] = React.useState('')
  const [canSubmit, setCanSubmit] = React.useState(false)
  const [wsRole, setWsRole] = React.useState<WorkspaceRole>('member')
  const [projRole, setProjRole] = React.useState<ProjectRole>('reviewer')
  const [result, setResult] = React.useState<InviteResult | null>(null)
  const [copied, setCopied] = React.useState(false)

  const inviteMember = useInviteMember(workspaceId)
  const inviteStakeholder = useInviteStakeholder(workspaceId)
  const pending = inviteMember.isPending || inviteStakeholder.isPending
  const effectiveProjectRole = allowedProjectRoles.includes(projRole) ? projRole : allowedProjectRoles[0]

  const reset = () => {
    setEmail('')
    setDisplayName('')
    setProfessionalLabel('')
    setCanSubmit(false)
    setWsRole('member')
    setProjRole('reviewer')
    setResult(null)
    setCopied(false)
  }

  const close = (next: boolean) => {
    if (!next) reset()
    onOpenChange(next)
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (pending || !email.trim()) return
    try {
      if (mode === 'member') {
        setResult(await inviteMember.mutateAsync({ email, role: wsRole }))
      } else {
        if (!projectId) return
        setResult(
          await inviteStakeholder.mutateAsync({
            email,
            projectId,
            role: effectiveProjectRole,
            displayName: displayName || null,
            professionalLabel,
            canSubmitDeliverables: effectiveProjectRole === 'reviewer' && canSubmit,
          }),
        )
      }
    } catch {
      /* toast already raised by the mutation */
    }
  }

  const copy = async () => {
    if (!result?.token) return
    try {
      await navigator.clipboard.writeText(inviteUrl(result.token))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('Could not copy — select the link and copy it manually')
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent size="lg">
        {result ? (
          <>
            <DialogHeader>
              <DialogTitle>
                {result.token ? 'Invitation created' : 'Project access added'}
              </DialogTitle>
              <DialogDescription>
                {result.token ? (
                  <>
                    Send this link to {email}.{' '}
                    {result.expiresAt && (
                      <>
                        It expires {relative(result.expiresAt)} (
                        {absolute(result.expiresAt)}) and can be used once.
                      </>
                    )}
                  </>
                ) : result.invitationId ? (
                  <>
                    This person already has a pending invitation in this workspace.
                    Their existing invitation link also activates access to this
                    project. Its expiry stays the same.
                  </>
                ) : (
                  <>
                    This person is already active here. They can sign in to open
                    this project with the role you assigned.
                  </>
                )}
              </DialogDescription>
            </DialogHeader>
            <DialogBody>
              {result.token && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-2)] p-2">
                    <Link2 className="h-4 w-4 shrink-0 text-[var(--color-text-subtle)]" />
                    <code className="min-w-0 flex-1 truncate text-xs">
                      {inviteUrl(result.token)}
                    </code>
                    <Button type="button" size="sm" variant="ghost" onClick={copy}>
                      {copied ? (
                        <Check className="h-4 w-4" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Copy it now — this link cannot be shown again here. If you lose
                    it, revoke the invitation and send a new one.
                  </p>
                </div>
              )}
            </DialogBody>
            <DialogFooter>
              <Button variant="ghost" onClick={() => reset()}>
                Invite someone else
              </Button>
              <Button
                data-modal-primary
                className="rounded-lg bg-deep text-white"
                onClick={() => close(false)}
              >
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form className="modal-form" onSubmit={submit}>
            <DialogHeader>
              <DialogTitle>
                {mode === 'member'
                  ? 'Invite a workspace member'
                  : 'Invite an external stakeholder'}
              </DialogTitle>
              <DialogDescription>
                {mode === 'member'
                  ? 'They join the workspace, then get added to projects individually.'
                  : `They get access to ${projectName ?? 'this project'} only, and never a workspace role.`}
              </DialogDescription>
            </DialogHeader>
            <DialogBody>
              <div className="space-y-4 py-2">
                <FormRow label="Email" htmlFor="invite-email">
                  <Input
                    id="invite-email"
                    type="email"
                    required
                    autoFocus
                    placeholder="person@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={pending}
                  />
                </FormRow>

                {mode === 'stakeholder' && (
                  <FormRow label="Name (optional)" htmlFor="invite-name">
                    <Input
                      id="invite-name"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      disabled={pending}
                    />
                  </FormRow>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="invite-role">
                    {mode === 'member' ? 'Workspace role' : 'Project role'}
                  </Label>
                  <select
                    id="invite-role"
                    className="h-9 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-sm"
                    value={mode === 'member' ? wsRole : effectiveProjectRole}
                    disabled={pending}
                    onChange={(e) =>
                      mode === 'member'
                        ? setWsRole(e.target.value as WorkspaceRole)
                        : setProjRole(e.target.value as ProjectRole)
                    }
                  >
                    {(mode === 'member'
                      ? allowedWorkspaceRoles
                      : allowedProjectRoles
                    ).map((r) => (
                      <option key={r} value={r}>
                        {mode === 'member'
                          ? WORKSPACE_ROLE_LABELS[r as WorkspaceRole]
                          : PROJECT_ROLE_LABELS[r as ProjectRole]}
                      </option>
                    ))}
                  </select>
                  {mode === 'member' && wsRole === 'owner' && (
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Only an existing owner can invite an owner.
                    </p>
                  )}
                </div>
                {mode === 'stakeholder' && (
                  <React.Suspense
                    fallback={
                      <p className="text-xs">Loading invitation settings…</p>
                    }
                  >
                    <InviteParticipantFields
                      label={professionalLabel}
                      onLabel={setProfessionalLabel}
                      canSubmit={canSubmit}
                      onCanSubmit={setCanSubmit}
                      showSubmission={effectiveProjectRole === 'reviewer'}
                      disabled={pending}
                    />
                  </React.Suspense>
                )}
              </div>
            </DialogBody>
            <DialogFooter>
              <Button
                data-modal-cancel
                type="button"
                variant="ghost"
                onClick={() => close(false)}
                disabled={pending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending || !email.trim()}>
                {pending ? 'Creating…' : 'Create invite link'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
