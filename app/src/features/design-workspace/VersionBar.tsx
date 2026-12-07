import { VersionComparison } from '@/features/design-review/VersionComparison'
import { Link } from 'react-router'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  PanelRight,
  RefreshCw,
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/ui/dropdown-menu'
import type { DesignUtility } from './panelRoute'
import { Button } from '@/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip'
import { VersionMenu } from './VersionMenu'
import { PublishDraftButton } from './PublishDraftButton'
import { DiscardDraftButton } from './DiscardDraftButton'
import type { AssetVersionRow } from './queries'
import type { AssetNeighborRow } from '@/features/designs/queries'
import { PresenceStack } from '@/features/realtime/PresenceStack'

interface Props {
  panelOpen?: boolean
  onTogglePanel?: () => void
  onUtility: (utility: DesignUtility) => void
  reloadDocument: (() => void) | null
  workspaceId: string
  projectId: string
  assetId: string
  assetName: string
  activeVersion: AssetVersionRow | null
  versions: AssetVersionRow[]
  currentVersionId: string | null
  showLatest: boolean
  canSetCurrent: boolean
  canPublishVersion: boolean
  canDiscardVersion: boolean
  canCreateVersion: boolean
  neighbors: AssetNeighborRow[]
  scopeQuery?: string
  revisionScopeQuery?: string
}

export function VersionBar({
  panelOpen,
  onTogglePanel,
  onUtility,
  reloadDocument,
  workspaceId,
  projectId,
  assetId,
  assetName,
  activeVersion,
  versions,
  currentVersionId,
  showLatest,
  canSetCurrent,
  canPublishVersion,
  canDiscardVersion,
  canCreateVersion,
  neighbors,
  scopeQuery,
  revisionScopeQuery,
}: Props) {
  const idx = neighbors.findIndex((n) => n.id === assetId)
  const prev = idx > 0 ? neighbors[idx - 1] : undefined
  const next =
    idx >= 0 && idx < neighbors.length - 1 ? neighbors[idx + 1] : undefined
  const suffix = scopeQuery ? `?${scopeQuery}` : ''
  const isDraftActive = activeVersion?.status === 'draft'

  return (
    <div className="review-version-bar review-topbar">
      <Button asChild variant="ghost" size="sm" className="review-back-designs">
        <Link
          to={`/workspace/${workspaceId}/project/${projectId}/designs${suffix}`}
          aria-label="Back to designs"
        >
          <ArrowLeft className="h-4 w-4" /> Designs
        </Link>
      </Button>
      <NeighborButton
        target={prev}
        direction="prev"
        workspaceId={workspaceId}
        projectId={projectId}
        suffix={suffix}
      />
      <div className="review-topbar-title">
        <span aria-hidden="true" className="review-topbar-slash">
          /
        </span>
        <h1 className="min-w-0 truncate text-sm font-semibold">{assetName}</h1>
        <VersionMenu
          workspaceId={workspaceId}
          projectId={projectId}
          assetId={assetId}
          assetName={assetName}
          activeVersion={activeVersion}
          versions={versions}
          currentVersionId={currentVersionId}
          showLatest={showLatest}
          canSetCurrent={canSetCurrent}
          canCreateVersion={canCreateVersion}
          onOpenHistory={() => onUtility('versions')}
          scopeQuery={revisionScopeQuery}
        />
      </div>
      <VersionComparison
        versions={versions}
        activeVersionId={activeVersion?.id ?? null}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="lg" variant="ghost" aria-label="Design actions">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => onUtility('details')}>
            Design details
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onUtility('files')}>
            Revision files
          </DropdownMenuItem>
          {reloadDocument && (
            <DropdownMenuItem onSelect={reloadDocument}>
              <RefreshCw size={16} /> Reload document
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <button
        className="review-panel-toggle"
        aria-label={panelOpen ? 'Hide panel' : 'Show panel'}
        title={panelOpen ? 'Hide panel' : 'Show panel'}
        aria-pressed={panelOpen}
        aria-expanded={panelOpen}
        aria-controls="review-discussions"
        onClick={onTogglePanel}
      >
        <PanelRight size={18} aria-hidden="true" />
      </button>
      <PresenceStack versionId={activeVersion?.id ?? null} />
      {activeVersion && (
        <div className="flex items-center gap-1">
          {isDraftActive && canDiscardVersion && (
            <DiscardDraftButton
              workspaceId={workspaceId}
              projectId={projectId}
              assetId={assetId}
              version={activeVersion}
              scopeQuery={scopeQuery}
            />
          )}
          {
            <PublishDraftButton
              key={activeVersion.id}
              showButton={Boolean(canPublishVersion && isDraftActive)}
              workspaceId={workspaceId}
              projectId={projectId}
              assetId={assetId}
              version={activeVersion}
              currentVersionId={currentVersionId}
              canSetCurrent={canSetCurrent}
            />
          }
        </div>
      )}
      <NeighborButton
        target={next}
        direction="next"
        workspaceId={workspaceId}
        projectId={projectId}
        suffix={suffix}
      />
    </div>
  )
}

function NeighborButton({
  target,
  direction,
  workspaceId,
  projectId,
  suffix,
}: {
  target: AssetNeighborRow | undefined
  direction: 'prev' | 'next'
  workspaceId: string
  projectId: string
  suffix: string
}) {
  const Icon = direction === 'prev' ? ChevronLeft : ChevronRight
  const label = direction === 'prev' ? 'Previous asset' : 'Next asset'
  if (!target) return null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          asChild
          variant="ghost"
          size="icon"
          aria-label={`${label}: ${target.name}`}
        >
          <Link
            to={`/workspace/${workspaceId}/project/${projectId}/asset/${target.id}${suffix}`}
          >
            <Icon className="h-4 w-4" />
          </Link>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{target.name}</TooltipContent>
    </Tooltip>
  )
}
