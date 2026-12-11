import { absolute } from '@/lib/formatDate'
import { useConfirm } from '@/ui/dialog'
import { useReferenceDirty } from './ReferenceActivity'
import { useEffect, useState } from 'react'
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { humanizeError } from '@/features/shared/errors'
import { Button } from './PlanningButton'
import {
  type ReferenceCard,
  planningRpc,
  usePlanningAction,
  uploadPlanning,
  planningFileAccept,
  help,
} from './queries'
import FilePreview from './FilePreview'
function Discussion({
  card,
  projectId,
  canContribute,
  shared,
}: {
  card: ReferenceCard
  projectId: string
  canContribute: boolean
  shared: boolean
}) {
  const { user } = useSession(),
    [note, setNote] = useState(''),
    action = usePlanningAction(projectId)
  const query = useInfiniteQuery({
    queryKey: ['reference-comments', user?.id, card.id],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      planningRpc<{
        rows: {
          id: string
          body: string
          author: string
          created_at: string
          is_internal?: boolean
        }[]
        nextCursor: string | null
      }>('get_reference_comments', {
        p_card_id: card.id,
        p_after: pageParam,
        p_limit: 30,
      }),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  })
  useReferenceDirty(Boolean(note))
  return (
    <section
      className="space-y-3 border-t border-[var(--line)] pt-3"
      aria-label="Reference discussion"
    >
      {query.isLoading ? (
        <p className={help}>Loading comments…</p>
      ) : query.isError ? (
        <p role="alert">
          Could not load comments.{' '}
          <button className="auth-link" onClick={() => void query.refetch()}>
            Retry
          </button>
        </p>
      ) : (
        query.data?.pages
          .flatMap((p) => p.rows)
          .map((n) => (
            <div key={n.id}>
              <p className={help}>
                {n.author} · {n.is_internal ? 'Internal note · ' : ''}
                {absolute(n.created_at)}
              </p>
              <p className="whitespace-pre-wrap break-words text-sm">
                {n.body}
              </p>
            </div>
          ))
      )}
      {query.hasNextPage && (
        <button
          className="auth-link text-sm"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          More comments
        </button>
      )}
      {canContribute && (
        <>
          <label className="block text-sm">
            Reference comment
            <span className={'block ' + help}>
              {shared
                ? 'Visible to project participants.'
                : 'Internal team note; stays private after sharing.'}
            </span>
            <textarea
              aria-label="Reference comment"
              className="auth-field mt-1 min-h-20 w-full"
              maxLength={3000}
              value={note}
              disabled={action.busy}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <Button
            size="sm"
            disabled={!note.trim() || action.busy}
            onClick={async () => {
              if (
                (
                  await action.run('add_reference_comment', {
                    p_card_id: card.id,
                    p_body: note,
                    p_internal: !shared,
                  })
                ).ok
              )
                setNote('')
            }}
          >
            Post comment
          </Button>
        </>
      )}
      {action.error && (
        <p role="alert" className="text-sm text-danger">
          {action.error}
        </p>
      )}
    </section>
  )
}
export default function ReferenceCardView({
  card,
  projectId,
  canManage,
  canContribute,
  shared = true,
  onUploading,
}: {
  card: ReferenceCard
  projectId: string
  canManage: boolean
  canContribute: boolean
  shared?: boolean
  onUploading: (busy: boolean) => void
}) {
  const confirmAction = useConfirm()

  const { user } = useSession(),
    qc = useQueryClient(),
    action = usePlanningAction(projectId),
    [discussion, setDiscussion] = useState(false),
    [uploading, setUploading] = useState(false),
    [fileError, setFileError] = useState('')
  const [title, setTitle] = useState(card.title),
    [description, setDescription] = useState(card.description),
    [url, setUrl] = useState(card.url ?? ''),
    [version, setVersion] = useState(card.editVersion)
  const dirty =
    title !== card.title ||
    description !== card.description ||
    url !== (card.url ?? '')
  useEffect(() => {
    if (!dirty) {
      setTitle(card.title)
      setDescription(card.description)
      setUrl(card.url ?? '')
      setVersion(card.editVersion)
    }
  }, [card.editVersion, card.title, card.description, card.url, dirty])
  const mine = card.preferences.find((p) => p.userId === user?.id),
    [preferenceNote, setPreferenceNote] = useState(mine?.note ?? '')
  useEffect(() => setPreferenceNote(mine?.note ?? ''), [mine?.note])
  useReferenceDirty(dirty || preferenceNote !== (mine?.note ?? ''))
  const reset = () => {
    setTitle(card.title)
    setDescription(card.description)
    setUrl(card.url ?? '')
    setVersion(card.editVersion)
    action.clearError()
  }
  const busy = action.busy || uploading
  return (
    <article
      aria-label={card.title}
      className="min-w-0 space-y-3 rounded-xl border border-[var(--line)] bg-[var(--white)] p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="break-words font-semibold">{card.title}</h2>
        {card.selected && (
          <span className="rounded bg-[var(--paper-2)] px-2 py-1 text-xs font-medium">
            Included in brief direction
          </span>
        )}
      </div>
      <p className={help}>
        {card.areaPath ?? 'Project-wide'} · Suggested by {card.authorName}
      </p>
      {card.file && <FilePreview file={card.file} />}
      <p className="whitespace-pre-wrap break-words text-sm">
        {card.description}
      </p>
      {card.url && (
        <a
          className="auth-link break-all text-sm"
          href={card.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open source reference
        </a>
      )}
      {canContribute && (
        <div className="space-y-2">
          <label className="block text-sm">
            Your preference note
            <input
              className="auth-field mt-1 w-full"
              value={preferenceNote}
              maxLength={2000}
              disabled={busy}
              onChange={(e) => setPreferenceNote(e.target.value)}
              placeholder="What do you like or want to change?"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['shortlisted', 'Shortlist'],
                ['liked', 'Like'],
                ['rejected', 'Not for us'],
              ] as const
            ).map(([choice, label]) => (
              <Button
                key={choice}
                size="sm"
                variant={mine?.choice === choice ? 'primary' : 'secondary'}
                aria-pressed={mine?.choice === choice}
                disabled={busy}
                onClick={() =>
                  void action.run('set_reference_preference', {
                    p_card_id: card.id,
                    p_choice: choice,
                    p_note: preferenceNote,
                    p_internal: !shared,
                  })
                }
              >
                {label}
              </Button>
            ))}
            {mine && (
              <button
                className="auth-link text-xs"
                disabled={busy}
                onClick={() =>
                  void action.run('set_reference_preference', {
                    p_card_id: card.id,
                    p_choice: null,
                    p_note: '',
                  })
                }
              >
                Clear preference
              </button>
            )}
          </div>
          <p className={help}>
            A preference helps the team understand your direction; it does not
            approve a design.
          </p>
        </div>
      )}
      {card.preferences.length > 0 && (
        <ul className={help}>
          {card.preferences.map((p) => (
            <li key={p.userId} className="break-words">
              {p.name}
              {p.isInternal ? ' (internal)' : ''}: {p.choice}
              {p.note ? ` — ${p.note}` : ''}
            </li>
          ))}
        </ul>
      )}
      {canManage && shared && (
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() =>
            void action.run('set_reference_selection', {
              p_card_id: card.id,
              p_selected: !card.selected,
              p_expected_version: card.editVersion,
            })
          }
        >
          {card.selected ? 'Remove from brief' : 'Include in brief'}
        </Button>
      )}
      {card.canEdit && (
        <details>
          <summary className="auth-link cursor-pointer text-sm">
            Edit reference or attach a file
          </summary>
          <div className="mt-3 space-y-3">
            <label className="block text-sm">
              Reference title
              <input
                className="auth-field mt-1 w-full"
                maxLength={200}
                value={title}
                disabled={busy}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label className="block text-sm">
              Reference details
              <textarea
                className="auth-field mt-1 min-h-20 w-full"
                maxLength={5000}
                value={description}
                disabled={busy}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <label className="block text-sm">
              Reference URL
              <input
                className="auth-field mt-1 w-full"
                type="url"
                maxLength={2000}
                value={url}
                disabled={busy}
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={busy || !dirty || !title.trim()}
                onClick={async () => {
                  const r = await action.run('save_reference_card', {
                    p_board_id: card.boardId,
                    p_card_id: card.id,
                    p_expected_version: version,
                    p_title: title,
                    p_description: description,
                    p_url: url || null,
                  })
                  if (r.ok) action.clearError()
                }}
              >
                Save reference
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={reset}
              >
                Reload reference
              </Button>
            </div>
            <label className="block text-sm">
              Attach reference file
              <input
                className="mt-2 block max-w-full text-sm"
                type="file"
                accept={planningFileAccept}
                disabled={busy || dirty}
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (!file) return
                  setUploading(true)
                  onUploading(true)
                  setFileError('')
                  try {
                    await uploadPlanning(
                      file,
                      { referenceId: card.id },
                      card.editVersion,
                    )
                  } catch (error) {
                    setFileError(humanizeError(error))
                  } finally {
                    setUploading(false)
                    onUploading(false)
                    await Promise.all([
                      qc.invalidateQueries({ queryKey: ['reference-board'] }),
                      qc.invalidateQueries({ queryKey: ['reference-boards'] }),
                    ])
                  }
                }}
              />
            </label>
            <p className={help}>
              Images, PDF, TXT, DOCX or XLSX; up to 50 MB. Save text edits
              before uploading. Previous uploaded copies are retained for
              reviewed revisions.
            </p>
            {card.file && (
              <button
                className="auth-link text-xs"
                disabled={busy || dirty}
                onClick={() =>
                  void action.run('remove_reference_attachment', {
                    p_card_id: card.id,
                    p_expected_version: card.editVersion,
                  })
                }
              >
                Remove current attachment
              </button>
            )}
            <button
              className="auth-link block text-xs"
              disabled={busy}
              onClick={async () => {
                if (
                  (await confirmAction({ title: 'Archive this reference?', description: "Reviewed snapshots retain their copy.", confirmLabel: "Archive reference", tone: 'danger' }))
                )
                  void action.run('archive_reference_card', {
                    p_card_id: card.id,
                    p_expected_version: card.editVersion,
                  })
              }}
            >
              Archive reference
            </button>
          </div>
        </details>
      )}
      <button
        className="auth-link text-sm"
        aria-expanded={discussion}
        onClick={() => setDiscussion(!discussion)}
      >
        {discussion ? 'Hide comments' : `Comments (${card.commentCount})`}
      </button>
      {discussion && (
        <Discussion
          card={card}
          projectId={projectId}
          canContribute={canContribute}
          shared={shared}
        />
      )}{' '}
      {(action.error || fileError) && (
        <p role="alert" className="text-sm text-danger">
          {action.error || fileError}
        </p>
      )}
      {uploading && (
        <p role="status" className={help}>
          Uploading reference…
        </p>
      )}
    </article>
  )
}
