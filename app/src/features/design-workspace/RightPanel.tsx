import { isOpenDrawingMark } from '@/features/design-review/model'
import { ReviewSelect } from '@/features/design-review/ReviewSelect'
import { useAnnotationsForVersion } from '@/features/annotations/queries'
import { useCommentsForVersion } from '@/features/comments/queries'
import type { ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs'
import { CommentsPanel } from '@/features/comments/CommentsPanel'
import { DesignRequirementPanel } from '@/features/design-review/DesignRequirementPanel'
import { FeedbackPanel } from '@/features/design-review/FeedbackPanel'
import { ApprovalsTabPanel } from '@/features/approvals/ApprovalsTabPanel'
import { ReviewsTabPanel } from '@/features/reviews/ReviewsTabPanel'
import { designPanelRoute, feedbackRevisionParams } from './panelRoute'
import type { AssetVersionRow } from './queries'

interface Props {
  workspaceId: string
  projectId: string
  assetId: string
  versions: AssetVersionRow[]
  version: AssetVersionRow | null
  canEditAsset: boolean
  canComment: boolean
  canResolveComment: boolean
  canEditOwnComment: boolean
  canViewReviews: boolean
  canCreateReview: boolean
  canViewApprovals: boolean
  canCreateApproval: boolean
  canViewRequirements: boolean
  canAssessRequirements: boolean
  isInternal: boolean
  internalReview?: ReactNode
  onFocusAnnotation: (annotationId: string) => void
}

export function RightPanel({
  workspaceId,
  projectId,
  assetId,
  versions,
  version,
  canEditAsset,
  canComment,
  canResolveComment,
  canEditOwnComment,
  canViewReviews,
  canCreateReview,
  canViewApprovals,
  canCreateApproval,
  canViewRequirements,
  canAssessRequirements,
  isInternal,
  internalReview,
  onFocusAnnotation,
}: Props) {
  const [params, setParams] = useSearchParams()
  const route = designPanelRoute(params)
  const annotations = useAnnotationsForVersion(version?.id)
  const comments = useCommentsForVersion(
    version?.id,
    annotations.data?.map((mark) => mark.id) ?? [],
  )
  const roots =
    comments.data?.filter(
      (comment) => !comment.parent_comment_id && !comment.deleted_at,
    ) ?? []
  const threadsByMark = new Map<string, typeof roots>()
  let openCount = 0
  for (const thread of roots) {
    if (thread.target_annotation_id) {
      const threads = threadsByMark.get(thread.target_annotation_id) ?? []
      threads.push(thread)
      threadsByMark.set(thread.target_annotation_id, threads)
    } else if (!thread.resolved_at) {
      openCount += 1
    }
  }
  for (const mark of annotations.data ?? []) {
    const threads = threadsByMark.get(mark.id) ?? []
    if (isOpenDrawingMark(mark, threads))
      openCount += threads.filter((thread) => !thread.resolved_at).length || 1
  }

  const latest = versions[0]
  const returnVersion = versions.find(
    (candidate) =>
      candidate.id === params.get('feedbackReturn') &&
      version &&
      candidate.sequence > version.sequence,
  )
  const olderRevision = version && latest && version.sequence < latest.sequence
  const earlierAvailable = versions.some(
    (candidate) => version && candidate.sequence < version.sequence,
  )
  const revisionHref = (id: string, scope: 'current' | 'earlier') =>
    `/workspace/${workspaceId}/project/${projectId}/asset/${assetId}/v/${id}?${feedbackRevisionParams(params, scope)}`
  const showSignoff = Boolean(
    canViewReviews || canViewApprovals || internalReview,
  )
  const tab =
    (route.section === 'requirements' && !canViewRequirements) ||
    (route.section === 'signoff' && !showSignoff)
      ? 'feedback'
      : route.section

  function select(tab: string, scope?: 'current' | 'earlier') {
    const next = new URLSearchParams(params)
    next.set('tab', tab)
    next.delete('signoff')
    if (tab !== 'requirements') next.delete('requirement')
    if (tab === 'feedback') {
      const previous = params.get('feedback')
      next.set(
        'feedback',
        scope ?? (previous === 'earlier' ? 'earlier' : 'current'),
      )
    } else if (route.section === 'feedback') next.set('feedback', route.scope)
    if (tab !== 'feedback' || scope === 'earlier') {
      next.delete('comment')
      next.delete('annotation')
    }
    setParams(next, { replace: true })
  }

  const scopeControl = (
    <ReviewSelect<'current' | 'earlier'>
      label="Feedback scope"
      value={route.scope}
      options={[
        { value: 'current', label: 'This revision' },
        {
          value: 'earlier',
          label: 'Earlier revisions',
          disabled: !earlierAvailable,
        },
      ]}
      onChange={(scope) => select('feedback', scope)}
    />
  )

  return (
    <aside className="review-discussions" aria-label="Drawing panel">
      <Tabs
        value={tab}
        onValueChange={select}
        className="flex h-full min-h-0 flex-col"
      >
        <TabsList aria-label="Drawing panel sections">
          <TabsTrigger
            value="feedback"
            aria-label="Feedback"
            aria-description={
              openCount > 0 ? `${openCount} open on this revision` : undefined
            }
          >
            Feedback{' '}
            {openCount > 0 && (
              <span className="review-feedback-badge" aria-hidden="true">
                {openCount}
              </span>
            )}
          </TabsTrigger>
          {canViewRequirements && (
            <TabsTrigger value="requirements">Requirements</TabsTrigger>
          )}
          {showSignoff && <TabsTrigger value="signoff">Sign-off</TabsTrigger>}
        </TabsList>
        <div className="flex-1 overflow-auto">
          <TabsContent value="feedback" className="m-0">
            {version && (
              <>
                {olderRevision && (
                  <div className="review-feedback-revision">
                    <span>Viewing V{version.sequence}</span>
                    {returnVersion && (
                      <Link to={revisionHref(returnVersion.id, 'earlier')}>
                        Back to V{returnVersion.sequence} feedback
                      </Link>
                    )}
                    {returnVersion?.id !== latest.id && (
                      <Link to={revisionHref(latest.id, 'current')}>
                        {isInternal
                          ? 'Go to latest'
                          : 'Go to newest shared revision'}{' '}
                        (V{latest.sequence})
                      </Link>
                    )}
                  </div>
                )}
                {route.scope === 'earlier' ? (
                  <FeedbackPanel
                    key={version.id}
                    versionId={version.id}
                    versions={versions}
                    isInternal={isInternal}
                    scopeControl={scopeControl}
                    workspaceId={workspaceId}
                    projectId={projectId}
                    assetId={assetId}
                  />
                ) : (
                  <CommentsPanel
                    versionId={version.id}
                    workspaceId={workspaceId}
                    projectId={projectId}
                    canComment={canComment}
                    canResolve={canResolveComment}
                    canEditOwn={canEditOwnComment}
                    onFocusAnnotation={onFocusAnnotation}
                    designFeedback={{ internal: isInternal, scopeControl }}
                  />
                )}
              </>
            )}
          </TabsContent>
          {canViewRequirements && version && (
            <TabsContent value="requirements" className="m-0">
              <DesignRequirementPanel
                key={version.id}
                workspaceId={workspaceId}
                projectId={projectId}
                assetId={assetId}
                versionId={version.id}
                sequence={version.sequence}
                canEdit={canEditAsset}
                canAssess={canAssessRequirements}
              />
            </TabsContent>
          )}
          {showSignoff && version && (
            <TabsContent
              value="signoff"
              className="review-signoff-panel m-0"
              key={version.id}
            >
              {internalReview && (
                <details
                  open={
                    route.signoff === 'internal' || version.status === 'draft'
                  }
                >
                  <summary>Internal review & sharing</summary>
                  {internalReview}
                </details>
              )}
              {canViewApprovals && (
                <details open={route.signoff !== 'reviews'}>
                  <summary>Client approval</summary>
                  <ApprovalsTabPanel
                    workspaceId={workspaceId}
                    projectId={projectId}
                    assetId={assetId}
                    version={version}
                    latestVersion={versions[0]}
                    canCreate={canCreateApproval}
                  />
                </details>
              )}
              {canViewReviews && (
                <details
                  open={route.signoff === 'reviews' || !canViewApprovals}
                >
                  <summary>Reviews</summary>
                  <ReviewsTabPanel
                    workspaceId={workspaceId}
                    projectId={projectId}
                    assetId={assetId}
                    versionId={version.id}
                    sequence={version.sequence}
                    versionIsPublished={version.status === 'published'}
                    canCreate={canCreateReview}
                  />
                </details>
              )}
            </TabsContent>
          )}
        </div>
      </Tabs>
    </aside>
  )
}
