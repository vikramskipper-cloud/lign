import { useNavigate } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ChevronDown,
  Check,
  Star,
  MoreVertical,
  History,
  Plus,
  PenLine,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuPortal,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from '@/ui/dropdown-menu'
import { RevisionBadge } from './RevisionBadge'
import { ApprovalStatusBadge } from '@/features/approvals/ApprovalStatusBadge'
import { supabase } from '@/lib/supabase'
import { useApprovedDrawingVersions } from './useApprovedDrawingVersions'
import { qk } from '@/lib/queryKeys'
import { invalidateAssetsForProject } from '@/features/shared/invalidate'
import { humanizeError } from '@/features/shared/errors'
import { relative } from '@/lib/formatDate'
import type { AssetVersionRow } from './queries'

interface Props {
  workspaceId: string
  projectId: string
  assetId: string
  assetName: string
  activeVersion: AssetVersionRow | null
  versions: AssetVersionRow[]
  currentVersionId: string | null
  showLatest: boolean
  canSetCurrent: boolean
  canCreateVersion: boolean
  onOpenHistory: () => void
  scopeQuery?: string
}

export function VersionMenu({
  workspaceId,
  projectId,
  assetId,
  assetName,
  activeVersion,
  versions,
  currentVersionId,
  showLatest,
  canSetCurrent,
  canCreateVersion,
  onOpenHistory,
  scopeQuery,
}: Props) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const approved = useApprovedDrawingVersions(
    workspaceId,
    projectId,
    assetId,
    versions.length > 0,
  )

  const setCurrent = useMutation({
    mutationFn: async (versionId: string) => {
      const { error } = await supabase.rpc('set_current_version', {
        p_design_asset_id: assetId,
        p_version_id: versionId,
      })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success('Default preview updated')
      qc.invalidateQueries({ queryKey: qk.asset(assetId) })
      invalidateAssetsForProject(qc, projectId)
    },
    onError: (err) => toast.error(humanizeError(err)),
  })

  const createDraft = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('create_draft_version', {
        p_project_id: projectId,
        p_design_asset_id: assetId,
        p_label: null,
        p_notes: null,
      })
      if (error) throw error
      return data as string
    },
    onSuccess: (versionId) => {
      toast.success('Working draft created')
      invalidateAssetsForProject(qc, projectId)
      qc.invalidateQueries({ queryKey: ['project-design-plan', projectId] })
      qc.invalidateQueries({ queryKey: qk.assetVersions(assetId) })
      navigate(
        `/workspace/${workspaceId}/project/${projectId}/asset/${assetId}/v/${versionId}${suffix}`,
      )
    },
    onError: (err) => toast.error(humanizeError(err)),
  })

  const suffix = scopeQuery ? `?${scopeQuery}` : ''
  const latest = versions[0]
  const existingDraft = versions.find((v) => v.status === 'draft')

  return (
    <div className="review-revision-control">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="review-revision-trigger"
            aria-label={
              activeVersion
                ? `Revisions · V${activeVersion.sequence}`
                : 'Revisions'
            }
          >
            {activeVersion && (
              <span className="review-version-code">
                V{activeVersion.sequence}
              </span>
            )}
            <span className="review-revision-title">
              {activeVersion ? activeVersion.label : 'No revision'}
            </span>
            <ChevronDown size={15} aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          sideOffset={8}
          className="review-revision-menu"
          aria-label={`Revisions of ${assetName}`}
        >
          <DropdownMenuLabel>Revisions</DropdownMenuLabel>
          {versions.length === 0 && (
            <div className="review-menu-empty">No versions yet.</div>
          )}
          {versions.map((v) => {
            const isCurrent = v.id === currentVersionId
            const isActive = v.id === activeVersion?.id
            return (
              <div
                key={v.id}
                className="review-revision-row"
                data-active={isActive || undefined}
              >
                <DropdownMenuItem
                  className="review-revision-option"
                  aria-current={isActive ? 'true' : undefined}
                  onSelect={() =>
                    navigate(
                      `/workspace/${workspaceId}/project/${projectId}/asset/${assetId}/v/${v.id}${suffix}`,
                    )
                  }
                >
                  <div className="min-w-0">
                    <div className="review-revision-row-title">
                      <span className="review-version-code">V{v.sequence}</span>
                      {v.label && <span className="truncate">{v.label}</span>}
                    </div>
                    <div className="review-revision-meta">
                      {showLatest && v.id === latest?.id && (
                        <span className="review-revision-pill">Latest</span>
                      )}
                      <RevisionBadge
                        status={v.status}
                        latest={v.id === latest?.id}
                      />
                      {approved?.has(v.id) && (
                        <ApprovalStatusBadge status="approved" />
                      )}
                      {isCurrent && (
                        <span className="review-revision-pill">
                          <Star size={11} /> Default preview
                        </span>
                      )}
                      <span>{relative(v.published_at ?? v.created_at)}</span>
                    </div>
                  </div>
                  {isActive && (
                    <Check
                      className="review-revision-current"
                      size={17}
                      aria-hidden="true"
                    />
                  )}
                </DropdownMenuItem>
                {canSetCurrent && (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger
                      aria-label={`Actions for V${v.sequence}`}
                      className="review-revision-row-actions"
                    >
                      <MoreVertical size={17} aria-hidden="true" />
                    </DropdownMenuSubTrigger>
                    <DropdownMenuPortal
                      container={
                        document.fullscreenElement as HTMLElement | null
                      }
                    >
                      <DropdownMenuSubContent
                        sideOffset={6}
                        className="review-revision-submenu"
                      >
                        <DropdownMenuItem
                          disabled={v.status !== 'published' || isCurrent}
                          onSelect={() => setCurrent.mutate(v.id)}
                        >
                          <Star size={16} />{' '}
                          {isCurrent
                            ? 'Already the default preview'
                            : 'Set as default preview'}
                        </DropdownMenuItem>
                      </DropdownMenuSubContent>
                    </DropdownMenuPortal>
                  </DropdownMenuSub>
                )}
              </div>
            )
          })}
          {(canCreateVersion || versions.length > 0) && (
            <DropdownMenuSeparator />
          )}
          {canCreateVersion &&
            (existingDraft ? (
              <DropdownMenuItem
                className="review-new-draft"
                onSelect={() =>
                  navigate(
                    `/workspace/${workspaceId}/project/${projectId}/asset/${assetId}/v/${existingDraft.id}${suffix}`,
                  )
                }
              >
                <PenLine size={16} /> Continue{' '}
                {existingDraft.id === latest?.id ? 'working' : 'older'} draft V
                {existingDraft.sequence}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem
                className="review-new-draft"
                onSelect={() => createDraft.mutate()}
                disabled={createDraft.isPending}
              >
                <Plus size={16} /> New working draft
              </DropdownMenuItem>
            ))}
          {versions.length > 0 && (
            <DropdownMenuItem onSelect={onOpenHistory}>
              <History size={16} /> Revision history
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {activeVersion && (
        <div className="review-revision-status">
          <RevisionBadge
            status={activeVersion.status}
            latest={activeVersion.id === latest?.id}
          />
          {approved?.has(activeVersion.id) && (
            <ApprovalStatusBadge status="approved" />
          )}
        </div>
      )}
    </div>
  )
}
