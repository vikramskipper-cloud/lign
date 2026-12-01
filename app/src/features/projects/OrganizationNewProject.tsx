import { lazy, Suspense } from 'react'
import { Link } from 'react-router'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/ui/dialog'
import { useActiveWorkspaceId } from '@/shell/useActiveWorkspace'
import type { WorkspaceRow } from '@/shell/queries'
const NewProjectDialog = lazy(() =>
  import('./NewProjectDialog').then((m) => ({ default: m.NewProjectDialog })),
)
export default function OrganizationNewProject({
  orgId,
  workspaces,
  open,
  onOpenChange,
}: {
  orgId: string
  workspaces: WorkspaceRow[]
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const active = useActiveWorkspaceId(),
    selected =
      workspaces.find((w) => w.id === active.workspaceId)?.id ??
      workspaces[0]?.id
  if (selected)
    return (
      <Suspense
        fallback={open ? <p role="status">Loading project form…</p> : null}
      >
        <NewProjectDialog
          workspaceId={selected}
          workspaces={workspaces}
          open={open}
          onOpenChange={onOpenChange}
        />
      </Suspense>
    )
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="lign-warm management-dialog">
        <DialogTitle>New project</DialogTitle>
        <DialogDescription>
          You need a workspace with project creation access.
        </DialogDescription>
        <Link
          className="auth-link"
          to={`/settings/workspaces?org=${orgId}`}
          onClick={() => onOpenChange(false)}
        >
          Open workspace settings
        </Link>
      </DialogContent>
    </Dialog>
  )
}
