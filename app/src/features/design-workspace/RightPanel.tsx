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
import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { DesignDiscussionPanel } from './DesignDiscussionPanel'
import {
  designPanelRoute,
  feedbackRevisionParams,
  type DesignFeedbackScope,
} from './panelRoute'
import type { AssetVersionRow } from './queries'

interface Props {
  workspaceId: string
  projectId: string
  assetId: string
  versions: AssetVersionRow[]
  version: AssetVersionRow | null
  canEditAsset: boolean
  assetArchived: boolean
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
  assetArchived,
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
  const { user } = useSession()
  const discussionAccess = useQuery({
    queryKey: ['design-discussion-access', assetId, user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('can_open_design_discussion', {
        p_asset_id: assetId,
      })
      if (error) throw error
      return data === true
    },
  })
  const canViewDiscussion = Boolean(
    user && !discussionAccess.isError && discussionAccess.data,
  )
  const scope =
    route.scope === 'design' && !canViewDiscussion ? 'current' : route.scope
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

  function select(tab: string, selectedScope?: DesignFeedbackScope) {
    const next = new URLSearchParams(params)
    next.set('tab', tab)
    next.delete('signoff')
    if (tab !== 'requirements') next.delete('requirement')
    const previous = params.get('feedback')
    const rememberedScope =
      previous === 'design' && canViewDiscussion
        ? 'design'
        : previous === 'earlier'
          ? 'earlier'
          : 'current'
    if (tab === 'feedback')
      next.set('feedback', selectedScope ?? rememberedScope)
    else if (route.section === 'feedback') next.set('feedback', scope)
    if (tab !== 'feedback' || (selectedScope && selectedScope !== 'current')) {
      next.delete('comment')
      next.delete('annotation')
    }
    if (selectedScope && selectedScope !== 'design') next.delete('designThread')
    setParams(next, { replace: true })
  }

  const scopeOptions: {
    value: DesignFeedbackScope
    label: string
    disabled?: boolean
  }[] = [
    { value: 'current', label: 'This revision', disabled: !version },
    {
      value: 'earlier',
      label: 'Earlier revisions',
      disabled: !earlierAvailable,
    },
  ]
  if (canViewDiscussion)
    scopeOptions.push({ value: 'design', label: 'Design discussion' })
  const scopeControl = (
    <ReviewSelect<DesignFeedbackScope>
      label="Feedback scope"
      value={scope}
      options={scopeOptions}
      onChange={(nextScope) => select('feedback', nextScope)}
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
            {scope === 'design' ? (
              <DesignDiscussionPanel
                key={assetId}
                assetId={assetId}
                workspaceId={workspaceId}
                projectId={projectId}
                focusedId={params.get('designThread')}
                scopeControl={scopeControl}
                canComment={canComment && !assetArchived}
                canResolve={canResolveComment}
                canEditOwn={canEditOwnComment}
              />
            ) : version ? (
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
                {scope === 'earlier' ? (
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
            ) : (
              <div className="review-feedback-list">
                {canViewDiscussion && scopeControl}
                <p className="review-feedback-empty">
                  No revision feedback yet.
                </p>
              </div>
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
