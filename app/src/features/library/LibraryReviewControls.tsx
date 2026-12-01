import { useState } from 'react'
import { planningRpc } from '@/features/planning/queries'
import { useLibraryHistory, useLibraryAction, type Collection } from './queries'
import { SaveError } from './LibraryEditors'
export const statusLabel = {
  draft: 'Draft',
  in_review: 'In review',
  changes_requested: 'Changes requested',
  published: 'Published',
}
export function ReviewControls({
  collection,
  busy,
}: {
  collection: Collection
  busy: boolean
}) {
  const [note, setNote] = useState(''),
    action = useLibraryAction(),
    history = useLibraryHistory(collection.id, collection.canSeeDraft)
  const transition = async (p_action: string) => {
    const r = await action.run(() =>
      planningRpc('transition_library_collection', {
        p_collection_id: collection.id,
        p_expected_version: collection.edit_version,
        p_action,
        p_note: note,
      }),
    )
    if (r.ok) setNote('')
  }
  return (
    <section className="library-review" aria-label="Collection review">
      {collection.canReview && (
        <>
          <h2>Review this collection</h2>
          <label>
            Review feedback
            <textarea
              aria-label="Review feedback"
              maxLength={3000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              disabled={busy || action.busy}
            />
          </label>
          <div className="library-review-buttons">
            <button
              className="library-primary"
              disabled={busy || action.busy}
              onClick={() => void transition('publish')}
            >
              Approve & publish
            </button>
            <button
              className="library-secondary"
              disabled={busy || action.busy || !note.trim()}
              onClick={() => void transition('request_changes')}
            >
              Request changes
            </button>
          </div>
        </>
      )}
      <details>
        <summary>Review history</summary>
        {history.isLoading ? (
          <p>Loading history…</p>
        ) : history.isError ? (
          <p role="alert">
            Could not load history.{' '}
            <button
              className="library-text"
              onClick={() => void history.refetch()}
            >
              Retry
            </button>
          </p>
        ) : (
          <ol>
            {history.data?.map((e) => (
              <li key={e.id}>
                <strong>
                  {(
                    {
                      submit: 'Submitted for review',
                      publish: 'Published',
                      request_changes: 'Changes requested',
                      withdraw: 'Withdrawn',
                      revise: 'Draft revision started',
                      archive: 'Archived',
                    } as Record<string, string>
                  )[e.action] ?? 'Updated'}
                </strong>{' '}
                · {e.name} · {new Date(e.created_at).toLocaleDateString()}
                {e.note && <p>{e.note}</p>}
              </li>
            ))}
          </ol>
        )}
      </details>
      <SaveError error={action.error} />
    </section>
  )
}
