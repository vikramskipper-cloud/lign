import { RegisterDocumentReload } from '@/features/design-review/documentControls'
import * as React from 'react'
import {
  Link,
  Navigate,
  useParams,
  useSearchParams,
  useNavigate,
} from 'react-router'
import { EmptyState } from '@/ui/empty-state'
import { LoadingPage } from '@/ui/loading-page'
import { Button } from '@/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogBody,
  DialogHeader,
  DialogCloseFooter,
} from '@/ui/dialog'
import {
  designPanelRoute,
  focusDesignFeedback,
  type DesignUtility,
} from './panelRoute'
import { DetailsPanel } from './panels/DetailsPanel'
import { VersionsPanel } from './panels/VersionsPanel'
import { FilesPanel } from '@/features/files/FilesPanel'
import { ErrorBoundary } from '@/ui/error-boundary'
import { useAsset, useAssetNeighbors } from '@/features/designs/queries'
import { useCollections } from '@/features/collections/queries'
import { useDisciplines } from '@/features/disciplines/queries'
import { useProjectCapabilities } from '@/lib/capabilities'
import { useAssetVersions } from './queries'
import { useVersionFiles, type VersionFileRow } from '@/features/files/queries'
import { viewerFor } from '@/features/files/mime'
import { Viewer } from '@/features/files/Viewer'
import { FileSwitcher } from '@/features/files/FileSwitcher'
import { VersionBar } from './VersionBar'
import { RightPanel } from './RightPanel'
import { UploadDock } from '@/features/files/UploadDock'
import type { MarkTool } from '@/features/design-review/model'
import { useAnnotationsForVersion } from '@/features/annotations/queries'
import '@/features/design-review/review.css'
import { AnnotationTimeStrip } from '@/features/annotations/AnnotationTimeStrip'
import { useWorkspaceHotkeys } from './useWorkspaceHotkeys'
import { useVersionSubmission } from '@/features/deliverables/queries'

import {
  DesignAudience,
  useVersionAccess,
} from '@/features/version-access/queries'
const VersionAccessPanel = React.lazy(
  () => import('@/features/version-access/VersionAccessPanel'),
)

export const DesignWorkspaceHandle = { crumb: 'Asset' }

function pickActiveFile(
  files: VersionFileRow[],
  fileIdParam: string | undefined,
): { file: VersionFileRow | null; mismatch: boolean } {
  if (files.length === 0) return { file: null, mismatch: false }
  if (fileIdParam) {
    const match = files.find((vf) => vf.file.id === fileIdParam)
    if (match) return { file: match, mismatch: false }
    return { file: null, mismatch: true }
  }
  const primary = files.find((vf) => vf.role === 'primary')
  return { file: primary ?? files[0]!, mismatch: false }
}

export function DesignWorkspaceScreen() {
  const { ws_id, proj_id, asset_id, v_id, file_id } = useParams<{
    ws_id: string
    proj_id: string
    asset_id: string
    v_id?: string
    file_id?: string
  }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const [panelOpen, setPanelOpen] = React.useState(
    () =>
      typeof window === 'undefined' ||
      !window.matchMedia('(max-width: 1100px)').matches,
  )
  const [reloadDocument, setReloadDocument] = React.useState<
    (() => void) | null
  >(null)
  const registerReload = React.useCallback(
    (reload: (() => void) | null) => setReloadDocument(() => reload),
    [],
  )
  const panelRoute = designPanelRoute(searchParams)
  React.useEffect(() => {
    if (
      searchParams.has('annotation') ||
      searchParams.has('comment') ||
      searchParams.has('approval') ||
      searchParams.has('review') ||
      searchParams.has('requirement') ||
      (searchParams.has('tab') && !panelRoute.dialog)
    ) {
      setPanelOpen(true)
    }
  }, [searchParams, panelRoute.dialog])

  function openUtility(utility: DesignUtility) {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        next.set('panel', utility)
        return next
      },
      { replace: true },
    )
  }

  function closeUtility() {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        next.delete('panel')
        if (['details', 'files', 'versions'].includes(next.get('tab') ?? ''))
          next.delete('tab')
        return next
      },
      { replace: true },
    )
  }

  const asset = useAsset(asset_id)
  const versions = useAssetVersions(asset_id)
  const collections = useCollections(proj_id)
  const disciplines = useDisciplines(proj_id)
  const caps = useProjectCapabilities(proj_id ?? '', ws_id ?? '')
  const sourceVersionId =
    v_id ??
    versions.data?.find((v) => v.id === asset.data?.current_version_id)?.id ??
    versions.data?.[0]?.id
  const versionFiles = useVersionFiles(sourceVersionId)
  const versionSubmission = useVersionSubmission(sourceVersionId)
  const versionAccess = useVersionAccess(sourceVersionId)
  const [sharedFeedback, setSharedFeedback] = React.useState(false)
  React.useEffect(() => setSharedFeedback(false), [sourceVersionId])

  const scopeCollection = React.useMemo<string | null | 'unfiled'>(() => {
    const from = searchParams.get('from')
    if (from === 'unfiled') return 'unfiled'
    if (from?.startsWith('collection:')) return from.slice('collection:'.length)
    return asset.data?.collection_id ?? null
  }, [searchParams, asset.data?.collection_id])

  const scopeDiscipline =
    searchParams.get('discipline') || asset.data?.discipline_id || null

  const neighbors = useAssetNeighbors(proj_id, asset_id, {
    collection: scopeCollection,
    discipline: scopeDiscipline,
  })

  // Annotation authoring mode is lifted here so the P/Esc hotkeys can toggle it.
  const [authoringMode, setAuthoringMode] = React.useState<MarkTool | null>(
    null,
  )
  React.useEffect(() => setAuthoringMode(null), [sourceVersionId, file_id])

  const focusAnnotation = React.useCallback(
    (annotationId: string) => {
      setPanelOpen(true)
      window.dispatchEvent(
        new CustomEvent('lign:focus-design-mark', { detail: annotationId }),
      )
      setSearchParams(
        (prev) => {
          const next = focusDesignFeedback(prev)
          next.delete('comment')
          next.set('annotation', annotationId)
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  useWorkspaceHotkeys({
    onNewComment: () => {
      setPanelOpen(true)
      setSearchParams(
        (prev) => {
          const next = focusDesignFeedback(prev)
          next.delete('annotation')
          next.delete('comment')
          return next
        },
        { replace: true },
      )
    },
    onAddPin: () => {
      if (!caps.data?.['annotation.create'] || !caps.data?.['comment.create'])
        return
      setAuthoringMode((m) => (m === 'point' ? null : 'point'))
    },
    onEscape: () => {
      if (authoringMode !== null) {
        setAuthoringMode(null)
        return
      }
      // Close a focused annotation/comment if any.
      if (searchParams.get('annotation') || searchParams.get('comment')) {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev)
            next.delete('annotation')
            next.delete('comment')
            return next
          },
          { replace: true },
        )
      }
    },
  })

  if (asset.isLoading || versions.isLoading) return <LoadingPage />
  if (asset.isError || !asset.data || !ws_id || !proj_id || !asset_id) {
    return (
      <div className="p-8">
        <EmptyState
          title="Asset not found"
          description="It may have been archived or moved."
          action={
            <Button asChild size="sm" variant="secondary">
              <Link to={`/workspace/${ws_id}/project/${proj_id}/designs`}>
                Back to Designs
              </Link>
            </Button>
          }
        />
      </div>
    )
  }

  const allVersions = versions.data ?? []
  const currentVersionId = asset.data.current_version_id
  let activeVersion = null
  let versionMismatch = false
  if (v_id) {
    const match = allVersions.find((v) => v.id === v_id)
    if (match) activeVersion = match
    else versionMismatch = true
  } else if (currentVersionId) {
    activeVersion =
      allVersions.find((v) => v.id === currentVersionId) ??
      allVersions[0] ??
      null
  } else if (allVersions.length > 0) {
    activeVersion = allVersions[0] ?? null
  }

  if (
    versionAccess.isError &&
    (versionAccess.error as { code?: string }).code === '42501'
  )
    return (
      <VersionNotFound
        workspaceId={ws_id}
        projectId={proj_id}
        assetId={asset_id}
      />
    )

  const editableDraft =
    activeVersion?.status === 'draft' &&
    Boolean(
      versionAccess.data &&
      ['draft', 'changes_requested'].includes(versionAccess.data.stage),
    )

  const scopeQuery = new URLSearchParams()
  const from = searchParams.get('from')
  if (from) scopeQuery.set('from', from)
  if (searchParams.get('discipline'))
    scopeQuery.set('discipline', searchParams.get('discipline')!)
  const scopeQueryStr = scopeQuery.toString()
  const revisionScope = new URLSearchParams(scopeQuery)
  if (panelRoute.section === 'feedback' && panelRoute.scope === 'design') {
    revisionScope.set('tab', 'feedback')
    revisionScope.set('feedback', 'design')
    const thread = searchParams.get('designThread')
    if (thread) revisionScope.set('designThread', thread)
  }
  const revisionScopeQuery = revisionScope.toString()

  const workspaceHref = `/workspace/${ws_id}/project/${proj_id}/asset/${asset.data.id}${
    activeVersion ? `/v/${activeVersion.id}` : ''
  }`

  const canAnnotate = Boolean(
    caps.data?.['annotation.create'] && caps.data?.['comment.create'],
  )

  return (
    <DesignAudience.Provider
      value={
        versionAccess.data?.internal === false
          ? 'shared'
          : sharedFeedback && versionAccess.data?.internal
            ? 'shared'
            : 'internal'
      }
    >
      <RegisterDocumentReload.Provider value={registerReload}>
        <div className="design-review-workspace flex h-full min-h-0 flex-col">
          <VersionBar
            panelOpen={panelOpen}
            onTogglePanel={() => setPanelOpen((p) => !p)}
            workspaceId={ws_id}
            projectId={proj_id}
            assetId={asset.data.id}
            assetName={asset.data.name}
            activeVersion={activeVersion}
            versions={allVersions}
            currentVersionId={currentVersionId}
            showLatest={Boolean(versionAccess.data?.internal)}
            canSetCurrent={Boolean(caps.data?.['asset.set_current'])}
            canPublishVersion={
              Boolean(versionAccess.data?.canPublish) &&
              !versionSubmission.isLoading &&
              !versionSubmission.isError &&
              (!versionSubmission.data ||
                versionSubmission.data.stage === 'accepted')
            }
            canDiscardVersion={
              Boolean(caps.data?.['version.discard_draft']) &&
              !versionAccess.data?.history.length &&
              !versionSubmission.isLoading &&
              !versionSubmission.isError &&
              !versionSubmission.data
            }
            canCreateVersion={Boolean(caps.data?.['version.upload'])}
            neighbors={neighbors.data ?? []}
            scopeQuery={scopeQueryStr}
            revisionScopeQuery={revisionScopeQuery}
            onUtility={openUtility}
            reloadDocument={reloadDocument}
          />
          {versionSubmission.data && (
            <p className="border-b border-[var(--color-border)] bg-[var(--color-surface-2)] px-4 py-2 text-xs">
              This version belongs to a deliverable submission.{' '}
              <Link
                className="auth-link"
                to={`/workspace/${ws_id}/project/${proj_id}/deliverable/${versionSubmission.data.id}`}
              >
                Open submission and review history
              </Link>
              .
            </p>
          )}
          <div className="review-drawing-area relative flex min-h-0 flex-1">
            <main className="flex min-w-0 flex-1 flex-col">
              <ErrorBoundary>
                {versionMismatch ? (
                  <VersionNotFound
                    workspaceId={ws_id}
                    projectId={proj_id}
                    assetId={asset.data.id}
                  />
                ) : (
                  <ViewerRegion
                    workspaceId={ws_id}
                    projectId={proj_id}
                    assetId={asset.data.id}
                    versionId={activeVersion?.id ?? null}
                    isDraft={editableDraft}
                    fileIdParam={file_id}
                    scopeQuery={scopeQueryStr}
                    canAttach={
                      Boolean(caps.data?.['version.upload']) &&
                      !versionSubmission.isLoading &&
                      !versionSubmission.isError &&
                      (!versionSubmission.data ||
                        versionSubmission.data.stage === 'draft')
                    }
                    canDetach={
                      Boolean(caps.data?.['version.upload']) &&
                      !versionSubmission.isLoading &&
                      !versionSubmission.isError &&
                      (!versionSubmission.data ||
                        versionSubmission.data.stage === 'draft')
                    }
                    canAnnotate={canAnnotate}
                    canExportInternal={Boolean(versionAccess.data?.internal)}
                    authoringMode={authoringMode}
                    onAuthoringModeChange={setAuthoringMode}
                    workspaceHref={workspaceHref}
                  />
                )}
              </ErrorBoundary>
            </main>
            <div
              id="review-discussions"
              className="review-drawing-panel"
              hidden={!panelOpen}
            >
              <RightPanel
                workspaceId={ws_id}
                projectId={proj_id}
                assetId={asset.data.id}
                versions={allVersions}
                version={activeVersion}
                canEditAsset={Boolean(caps.data?.['asset.edit'])}
                assetArchived={Boolean(asset.data.archived_at)}
                canComment={Boolean(caps.data?.['comment.create'])}
                canResolveComment={Boolean(caps.data?.['comment.resolve'])}
                canEditOwnComment={Boolean(caps.data?.['comment.edit_own'])}
                canViewReviews={Boolean(caps.data?.['review.view'])}
                canCreateReview={Boolean(caps.data?.['review.create'])}
                canViewApprovals={Boolean(caps.data?.['approval.view'])}
                canCreateApproval={Boolean(caps.data?.['approval.request'])}
                canViewRequirements={Boolean(
                  versionAccess.data?.internal &&
                  caps.data?.['requirement.view'],
                )}
                canAssessRequirements={Boolean(
                  caps.data?.['requirement.assess'],
                )}
                isInternal={Boolean(versionAccess.data?.internal)}
                internalReview={
                  activeVersion && versionAccess.data?.internal ? (
                    <React.Suspense
                      fallback={
                        <p className="p-3 text-sm" role="status">
                          Loading internal review…
                        </p>
                      }
                    >
                      <VersionAccessPanel
                        key={activeVersion.id}
                        version={activeVersion}
                        sharedFeedback={sharedFeedback}
                        onSharedFeedback={setSharedFeedback}
                      />
                    </React.Suspense>
                  ) : undefined
                }
                onFocusAnnotation={focusAnnotation}
              />
            </div>
          </div>

          <Dialog
            open={Boolean(panelRoute.dialog)}
            onOpenChange={(open) => {
              if (!open) closeUtility()
            }}
          >
            <DialogContent size="lg" className="lign-warm">
              <DialogHeader>
                <DialogTitle>
                  {panelRoute.dialog === 'files'
                    ? 'Revision files'
                    : panelRoute.dialog === 'versions'
                      ? 'Revision history'
                      : 'Design details'}
                </DialogTitle>
                <DialogDescription>
                  {asset.data.name}
                  {panelRoute.dialog === 'versions' &&
                    ` · ${allVersions.length} ${allVersions.length === 1 ? 'revision' : 'revisions'}`}
                </DialogDescription>
              </DialogHeader>
              <DialogBody>
                {panelRoute.dialog === 'details' && (
                  <DetailsPanel
                    asset={asset.data}
                    collections={collections.data ?? []}
                    disciplines={disciplines.data ?? []}
                    canEdit={Boolean(caps.data?.['asset.edit'])}
                    canArchive={Boolean(caps.data?.['asset.archive'])}
                    canEditProject={Boolean(caps.data?.['project.edit'])}
                  />
                )}
                {panelRoute.dialog === 'files' && (
                  <FilesPanel
                    workspaceId={ws_id}
                    projectId={proj_id}
                    assetId={asset.data.id}
                    versionId={activeVersion?.id ?? null}
                    files={versionFiles.data ?? []}
                    activeFileId={
                      pickActiveFile(versionFiles.data ?? [], file_id).file?.file.id ??
                      null
                    }
                    isDraft={editableDraft}
                    scopeQuery={scopeQueryStr}
                  />
                )}
                {panelRoute.dialog === 'versions' && (
                  <VersionsPanel
                    workspaceId={ws_id}
                    projectId={proj_id}
                    assetId={asset.data.id}
                    versions={allVersions}
                    activeVersionId={activeVersion?.id ?? null}
                    showLatest={Boolean(versionAccess.data?.internal)}
                    currentVersionId={currentVersionId}
                    canSetCurrent={Boolean(caps.data?.['asset.set_current'])}
                    scopeQuery={revisionScopeQuery}
                  />
                )}
              </DialogBody>
              <DialogCloseFooter />
            </DialogContent>
          </Dialog>
        </div>
      </RegisterDocumentReload.Provider>
    </DesignAudience.Provider>
  )
}

function ViewerRegion({
  workspaceId,
  projectId,
  assetId,
  versionId,
  isDraft,
  fileIdParam,
  scopeQuery,
  canAttach,
  canDetach,
  canAnnotate,
  canExportInternal,
  authoringMode,
  onAuthoringModeChange,
  workspaceHref,
}: {
  workspaceId: string
  projectId: string
  assetId: string
  versionId: string | null
  isDraft: boolean
  fileIdParam: string | undefined
  scopeQuery: string
  canAttach: boolean
  canDetach: boolean
  canAnnotate: boolean
  canExportInternal: boolean
  authoringMode: MarkTool | null
  onAuthoringModeChange: (m: MarkTool | null) => void
  workspaceHref: string
}) {
  const files = useVersionFiles(versionId ?? undefined)
  const annotations = useAnnotationsForVersion(versionId ?? undefined),
    [params] = useSearchParams(),
    navigate = useNavigate()
  React.useEffect(() => {
    const a = annotations.data?.find((a) => a.id === params.get('annotation')),
      vf = files.data?.find((f) => f.id === a?.version_file_id)
    if (
      vf &&
      vf.file.id !== pickActiveFile(files.data ?? [], fileIdParam).file?.file.id
    )
      navigate(`${workspaceHref}/file/${vf.file.id}?${params.toString()}`, {
        replace: true,
      })
  }, [
    params,
    annotations.data,
    files.data,
    fileIdParam,
    navigate,
    workspaceHref,
  ])
  if (!versionId) return <NoVersions />
  if (files.isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-[var(--color-text-muted)]">
        Loading files…
      </div>
    )
  }
  const list = files.data ?? []
  const { file, mismatch } = pickActiveFile(list, fileIdParam)

  if (fileIdParam && mismatch) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <EmptyState
          title="File not in this version"
          description="The requested file doesn't belong to this version."
          action={
            <Button asChild size="sm" variant="secondary">
              <Link
                to={`/workspace/${workspaceId}/project/${projectId}/asset/${assetId}/v/${versionId}${
                  scopeQuery ? `?${scopeQuery}` : ''
                }`}
              >
                View primary file
              </Link>
            </Button>
          }
        />
      </div>
    )
  }

  if (list.length === 0) {
    return (
      <>
        <div className="flex flex-1 items-center justify-center">
          <EmptyState
            title={
              isDraft ? 'Drop files to attach' : 'This version has no files'
            }
            description={
              isDraft
                ? 'Drag files onto the dock below, or click Add files.'
                : 'No files were attached to this version.'
            }
          />
        </div>
        {isDraft && (
          <UploadDock
            versionId={versionId}
            projectId={projectId}
            assetId={assetId}
            files={[]}
            canAttach={canAttach}
            canDetach={canDetach}
          />
        )}
      </>
    )
  }

  const kind = file ? viewerFor(file.file.mime_type) : 'download-only'
  const isImage = kind === 'image'
  const isPdf = kind === 'pdf'
  const isVideo = kind === 'video'

  return (
    <>
      {list.length > 1 && (
        <FileSwitcher
          workspaceId={workspaceId}
          projectId={projectId}
          assetId={assetId}
          versionId={versionId}
          files={list}
          activeFileId={file?.file.id ?? ''}
          scopeQuery={scopeQuery}
        />
      )}
      <div className="relative flex-1 min-h-0">
        {file ? (
          <Viewer
            vf={file}
            review={
              isImage || isPdf
                ? {
                    workspaceId,
                    projectId,
                    versionId,
                    versionFileId: file.id,
                    workspaceHref,
                    mode: authoringMode,
                    onModeChange: onAuthoringModeChange,
                    canAnnotate,
                    canExportInternal,
                  }
                : undefined
            }
            videoBelowStrip={
              isVideo
                ? ({ getCurrentTime, seekTo, duration }) => (
                    <AnnotationTimeStrip
                      workspaceId={file.workspace_id}
                      projectId={projectId}
                      versionId={versionId}
                      versionFileId={file.id}
                      workspaceHref={workspaceHref}
                      getCurrentTime={getCurrentTime}
                      seekTo={seekTo}
                      duration={duration}
                      canAnnotate={canAnnotate}
                    />
                  )
                : undefined
            }
          />
        ) : (
          <NoVersions />
        )}
      </div>
      {isDraft && (
        <details className="review-draft-files">
          <summary>Working files · {list.length}</summary>
          <UploadDock
            versionId={versionId}
            projectId={projectId}
            assetId={assetId}
            files={list}
            canAttach={canAttach}
            canDetach={canDetach}
          />
        </details>
      )}
    </>
  )
}

function NoVersions() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <EmptyState
        title="This asset has no versions yet"
        description="Create a working draft to attach files."
      />
    </div>
  )
}

function VersionNotFound({
  workspaceId,
  projectId,
  assetId,
}: {
  workspaceId: string
  projectId: string
  assetId: string
}) {
  return (
    <div className="flex flex-1 items-center justify-center">
      <EmptyState
        title="Version not found"
        description="That version does not belong to this asset."
        action={
          <Button asChild size="sm" variant="secondary">
            <Link
              to={`/workspace/${workspaceId}/project/${projectId}/asset/${assetId}`}
            >
              Open design
            </Link>
          </Button>
        }
      />
    </div>
  )
}

// The workspace URL may include a stale file_id when the user changes versions.
// This helper redirects to the same URL minus the file segment. Currently unused
// (kept for potential future need); silence lint by exporting.
export function StripFileFromUrl({ to }: { to: string }) {
  return <Navigate to={to} replace />
}
