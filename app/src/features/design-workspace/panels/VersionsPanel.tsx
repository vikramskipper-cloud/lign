import { Link } from 'react-router'
import { MoreHorizontal } from 'lucide-react'
import { ApprovalStatusBadge } from '@/features/approvals/ApprovalStatusBadge'
import { useApprovedDrawingVersions } from '../useApprovedDrawingVersions'
import { useSetCurrentVersion } from '../useSetCurrentVersion'
import { RevisionBadge } from '../RevisionBadge'
import { EmptyState } from '@/ui/empty-state'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu'
import { relative, absolute } from '@/lib/formatDate'
import type { AssetVersionRow } from '../queries'

interface Props {
  workspaceId: string
  projectId: string
  assetId: string
  versions: AssetVersionRow[]
  activeVersionId: string | null
  showLatest: boolean
  currentVersionId: string | null
  canSetCurrent: boolean
  scopeQuery?: string
}

export function VersionsPanel({
  workspaceId,
  projectId,
  assetId,
  versions,
  activeVersionId,
  showLatest,
  currentVersionId,
  canSetCurrent,
  scopeQuery,
}: Props) {
  const approved = useApprovedDrawingVersions(
    workspaceId,
    projectId,
    assetId,
    versions.length > 0,
  )
  const setCurrent = useSetCurrentVersion(assetId, projectId)
  if (!versions.length) return <EmptyState title="No revisions yet" />
  const suffix = scopeQuery ? `?${scopeQuery}` : ''
  return (
    <ul className="modal-revision-list">
      {versions.map((version, index) => {
        const active = version.id === activeVersionId
        const current = version.id === currentVersionId
        const href = `/workspace/${workspaceId}/project/${projectId}/asset/${assetId}/v/${version.id}${suffix}`
        const timestamp = version.published_at ?? version.created_at
        return (
          <li
            className="modal-row modal-revision-row"
            key={version.id}
            data-selected={active}
          >
            <Link
              to={href}
              aria-current={active ? 'page' : undefined}
              className="min-w-0 flex-1"
            >
              <div className="modal-revision-title">
                <span className="modal-revision-code">V{version.sequence}</span>
                {version.label && (
                  <span className="truncate">{version.label}</span>
                )}
              </div>
              <div className="modal-revision-meta">
                {showLatest && index === 0 && (
                  <span className="modal-pill-latest">Latest</span>
                )}
                <RevisionBadge status={version.status} latest={index === 0} />
                {approved?.has(version.id) && (
                  <ApprovalStatusBadge status="approved" />
                )}
                {current && (
                  <span className="modal-pill-default">Default preview</span>
                )}
                <time dateTime={timestamp} title={absolute(timestamp)}>
                  {relative(timestamp)}
                </time>
                {version.deprecation_note && (
                  <span>{version.deprecation_note}</span>
                )}
              </div>
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`Actions for V${version.sequence}`}
                  className="modal-row-menu"
                >
                  <MoreHorizontal size={17} aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <Link to={href}>Open V{version.sequence}</Link>
                </DropdownMenuItem>
                {canSetCurrent && (
                  <DropdownMenuItem
                    disabled={
                      version.status !== 'published' ||
                      current ||
                      setCurrent.isPending
                    }
                    onSelect={() => setCurrent.mutate(version.id)}
                  >
                    {current
                      ? 'Already the default preview'
                      : 'Set as default preview'}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        )
      })}
    </ul>
  )
}
