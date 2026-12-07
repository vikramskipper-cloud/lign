import * as React from 'react'
import { EmptyState } from '@/ui/empty-state'
import { Button } from '@/ui/button'
import { relative, absolute } from '@/lib/formatDate'
import { useRequirementDiscussions } from './queries'
import { useCreateRequirementComment } from './mutations'

interface Props {
  workspaceId: string
  requirementId: string
  canComment: boolean
}

/**
 * Requirement-scoped discussions. Uses the additive comments.target_requirement_id
 * arm added by APP 008 §3.7. This is a minimal thread-per-comment renderer;
 * full APP 005 CommentsPanel reuse would require a version anchor which this
 * scope does not have.
 */
export function RequirementDiscussionsPanel({
  workspaceId,
  requirementId,
  canComment,
}: Props) {
  const q = useRequirementDiscussions(requirementId)
  const create = useCreateRequirementComment()
  const [body, setBody] = React.useState('')

  const submit = async () => {
    if (!body.trim()) return
    const submitted = body
    try {
      await create.mutateAsync({
        workspaceId,
        requirementId,
        body: submitted.trim(),
      })
      setBody((current) => (current === submitted ? '' : current))
    } catch {
      /* Keep the draft; the existing mutation displays the access error. */
    }
  }

  const rows = q.data ?? []

  return (
    <div className="space-y-3 p-3">
      {canComment && (
        <div className="space-y-2">
          <label
            className="sr-only"
            htmlFor={`requirement-comment-${requirementId}`}
          >
            Comment on this requirement
          </label>
          <textarea
            id={`requirement-comment-${requirementId}`}
            className="min-h-16 w-full rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-sm outline-none focus-visible:ring-1 focus-visible:ring-[var(--color-border-strong)]"
            placeholder="Discuss this requirement…"
            disabled={create.isPending}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="flex justify-end">
            <Button
              size="sm"
              disabled={!body.trim() || create.isPending}
              onClick={submit}
            >
              Post
            </Button>
          </div>
        </div>
      )}
      {q.isLoading ? (
        <p className="text-xs text-[var(--color-text-muted)]">Loading…</p>
      ) : rows.length === 0 ? (
        <EmptyState title="No discussions yet" />
      ) : (
        <ul className="space-y-2">
          {rows.map((c) => (
            <li
              key={c.id}
              className="rounded-[var(--radius-sm)] border border-[var(--color-border)] p-2 text-sm"
            >
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium">
                  {c.author?.display_name ?? 'Unknown'}
                </span>
                <span
                  className="text-[10px] text-[var(--color-text-subtle)]"
                  title={absolute(c.created_at)}
                >
                  {relative(c.created_at)}
                </span>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-[var(--color-text)]">
                {c.body}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
