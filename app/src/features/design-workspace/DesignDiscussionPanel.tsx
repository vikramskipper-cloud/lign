import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { LockKeyhole } from 'lucide-react'
import { useSession } from '@/auth/SessionProvider'
import { CommentComposer } from '@/features/comments/CommentComposer'
import { CommentThreadCard } from '@/features/comments/CommentThreadCard'
import {
  useDesignDiscussion,
  type CommentRow,
} from '@/features/comments/queries'
import { Button } from '@/ui/button'
import { supabase } from '@/lib/supabase'
import { ReviewSelect } from '@/features/design-review/ReviewSelect'

interface Props {
  assetId: string
  workspaceId: string
  projectId: string
  focusedId: string | null
  scopeControl: ReactNode
  canComment: boolean
  canResolve: boolean
  canEditOwn: boolean
}

export function DesignDiscussionPanel({
  assetId,
  workspaceId,
  projectId,
  focusedId,
  scopeControl,
  canComment,
  canResolve,
  canEditOwn,
}: Props) {
  const { user } = useSession()
  const discussion = useDesignDiscussion(assetId, user?.id)
  const { data: people = [] } = useQuery({
    queryKey: ['design-discussion-people', assetId, user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await supabase.rpc(
        'list_design_discussion_people',
        {
          p_asset_id: assetId,
        },
      )
      if (error) throw error
      return (data as { id: string; name: string }[]).map(({ id, name }) => ({
        id,
        displayName: name,
      }))
    },
  })
  const [filter, setFilter] = useState<'open' | 'all'>('open')
  const roots: CommentRow[] = []
  const replies = new Map<string, CommentRow[]>()
  let focusedRootId: string | null = null
  for (const comment of discussion.data ?? []) {
    if (comment.id === focusedId) {
      focusedRootId = comment.parent_comment_id ?? comment.id
    }
    if (!comment.parent_comment_id) {
      roots.push(comment)
      continue
    }
    const group = replies.get(comment.parent_comment_id) ?? []
    group.push(comment)
    replies.set(comment.parent_comment_id, group)
  }
  const visible = roots
    .filter(
      (root) =>
        filter === 'all' || !root.resolved_at || root.id === focusedRootId,
    )
    .reverse()

  return (
    <section
      className="review-feedback-list"
      aria-labelledby="design-discussion-title"
    >
      <div className="review-feedback-filters">
        {scopeControl}
        <ReviewSelect
          label="Discussion status"
          value={filter}
          options={[
            { value: 'open', label: 'Open' },
            { value: 'all', label: 'All threads' },
          ]}
          onChange={setFilter}
        />
      </div>
      <div className="space-y-1">
        <h2 id="design-discussion-title" className="text-sm font-semibold">
          Design discussion
        </h2>
        <p className="flex items-center gap-1.5 text-xs text-[var(--color-text-muted)]">
          <LockKeyhole size={12} aria-hidden="true" />
          Internal · Across revisions
        </p>
      </div>
      {discussion.isPending ? (
        <p className="review-feedback-empty" role="status">
          Loading discussion…
        </p>
      ) : discussion.isError ? (
        <div className="review-feedback-empty" role="status">
          <p>Couldn’t load the discussion.</p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void discussion.refetch()}
          >
            Retry
          </Button>
        </div>
      ) : (
        <>
          {focusedId && !visible.some((root) => root.id === focusedRootId) && (
            <p className="review-feedback-empty" role="status">
              This thread is unavailable.
            </p>
          )}
          {visible.length === 0 && (
            <p className="review-feedback-empty">
              {roots.length
                ? 'No open threads.'
                : 'No design-wide threads yet.'}
            </p>
          )}
          {visible.map((root) => (
            <CommentThreadCard
              key={root.id}
              root={root}
              replies={replies.get(root.id) ?? []}
              participants={people}
              workspaceId={workspaceId}
              projectId={projectId}
              canComment={canComment}
              canResolve={canResolve}
              canEditOwn={canEditOwn}
              focused={root.id === focusedRootId}
              compact
            />
          ))}
        </>
      )}
      {canComment && (
        <div className="review-feedback-composer">
          <CommentComposer
            target={{ kind: 'design', assetId, workspaceId, projectId }}
            designPeople={people.filter((person) => person.id !== user?.id)}
            placeholder="Ask a question about this design…"
            compactUntilFocus
          />
        </div>
      )}
    </section>
  )
}
