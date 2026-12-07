import type { AssetVersionRow } from '@/features/design-workspace/queries'
import * as React from 'react'
import { Link } from 'react-router'
import { Plus, ShieldCheck } from 'lucide-react'
import { Button } from '@/ui/button'
import { EmptyState } from '@/ui/empty-state'
import { ApprovalStatusBadge } from './ApprovalStatusBadge'
import { relative } from '@/lib/formatDate'
import { useApprovalsForVersion } from './queries'
import { CreateApprovalDialog } from './CreateApprovalDialog'

interface Props {
  workspaceId: string
  projectId: string
  assetId: string
  version?: AssetVersionRow
  latestVersion?: AssetVersionRow
  canCreate: boolean
}

/**
 * RightPanel "Approvals" tab body for the Design Workspace.
 * Lists approvals on the current version + "Start approval" affordance.
 * Additive to APP 006 (reviews tab) and APP 005.
 */
export function ApprovalsTabPanel({
  workspaceId,
  projectId,
  assetId,
  version,
  latestVersion,
  canCreate,
}: Props) {
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const q = useApprovalsForVersion(version?.id)

  if (!version) {
    return <div className="p-3 text-sm text-[var(--color-text-muted)]">No version selected.</div>
  }

  const rows = q.data ?? []
  const newer = latestVersion && latestVersion.sequence > version.sequence ? latestVersion : undefined
  const canStart = canCreate && !newer && version.status === 'published'

  return (
    <div className="flex flex-col gap-2 p-3">
      <p className="text-sm font-medium">V{version.sequence}{version.label ? ` · ${version.label}` : ''}</p>
      {canCreate && newer ? (
        <div className="space-y-2 text-sm text-[var(--color-text-muted)]">
          <p>V{newer.sequence} is the latest revision. {newer.status === 'draft' ? 'Complete internal sign-off and publish it before requesting client approval.' : 'Request client approval from the latest published revision.'}</p>
          <Button asChild size="sm" variant="secondary">
            <Link to={`/workspace/${workspaceId}/project/${projectId}/asset/${assetId}/v/${newer.id}?tab=approvals`}>Open V{newer.sequence}</Link>
          </Button>
        </div>
      ) : canStart ? (
        <Button size="sm" onClick={() => setDialogOpen(true)}>
          <Plus className="mr-1 h-3.5 w-3.5" />
          Request approval for V{version.sequence}
        </Button>
      ) : canCreate && version.status !== 'published' ? (
        <p className="rounded-[var(--radius-sm)] border border-dashed border-[var(--color-border)] p-2 text-xs text-[var(--color-text-subtle)]">
          Complete internal sign-off and publish V{version.sequence} to request client approval.
        </p>
      ) : null}

      {q.isLoading ? (
        <p className="text-xs text-[var(--color-text-muted)]">Loading…</p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="h-6 w-6" />}
          title="No approval requests for this revision"
          description={canStart ? 'Start one above.' : undefined}
          className="mx-0"
        />
      ) : (
        <ul className="space-y-1.5">
          {rows.map((r) => (
            <li key={r.out_id}>
              <Link
                to={`/workspace/${workspaceId}/project/${projectId}/approval/${r.out_id}`}
                className="block rounded-[var(--radius-sm)] border border-transparent p-2 hover:border-[var(--color-border)] hover:bg-[var(--color-surface-2)]"
              >
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {r.out_title ?? 'Untitled approval'}
                  </span>
                  <ApprovalStatusBadge status={r.out_status} />
                </div>
                {r.out_expires_at && (
                  <p className="mt-0.5 text-[10px] text-[var(--color-text-subtle)]">
                    expires {relative(r.out_expires_at)}
                  </p>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}

      {canStart && (
        <CreateApprovalDialog
          workspaceId={workspaceId}
          projectId={projectId}
          designAssetId={assetId}
          version={version}
          open={dialogOpen}
          onOpenChange={setDialogOpen}
        />
      )}
    </div>
  )
}
