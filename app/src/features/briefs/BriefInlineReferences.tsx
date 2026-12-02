import { useContext, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import {
  useReferenceBoards,
  planningRpc,
  type ReferenceCard,
} from '@/features/planning/queries'
import {
  ReferenceSaveGuard,
  ReferenceActivity,
  ReferenceSaving,
  ReferenceUnsaved,
} from '@/features/planning/ReferenceActivity'
import {
  BoardForm,
  AddReference,
} from '@/features/planning/ReferenceBoardsScreen'
import ReferenceCardView from '@/features/planning/ReferenceCardView'
import ReferenceSnapshot from '@/features/planning/ReferenceSnapshot'
import ImportLibrary from '@/features/library/ImportLibrary'
export default function BriefInlineReferences(props: {
  projectId: string
  workspaceId: string
  snapshot?: ReferenceCard[]
  onDirtyChange: (dirty: boolean) => void
}) {
  return (
    <ReferenceSaveGuard onDirtyChange={props.onDirtyChange}>
      <References {...props} />
    </ReferenceSaveGuard>
  )
}
function References({
  projectId,
  workspaceId,
  snapshot,
}: {
  projectId: string
  workspaceId: string
  snapshot?: ReferenceCard[]
}) {
  const [params] = useSearchParams()
  const { user } = useSession(),
    boards = useReferenceBoards(projectId, !snapshot),
    [selected, setSelected] = useState(params.get('board') ?? ''),
    [adding, setAdding] = useState(false),
    activity = useContext(ReferenceActivity)
  const requestedBoard = params.get('board')
  useEffect(() => {
    if (requestedBoard) setSelected(requestedBoard)
  }, [requestedBoard])
  const board =
    boards.data?.boards.find((b) => b.id === selected) ?? boards.data?.boards[0]
  const cards = useInfiniteQuery({
    queryKey: ['reference-board', user?.id, board?.id],
    enabled: Boolean(user && board && !snapshot),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      planningRpc<{ cards: ReferenceCard[]; nextCursor: string | null }>(
        'get_reference_board',
        { p_board_id: board!.id, p_limit: 24, p_after: pageParam },
      ),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    refetchInterval: 30000,
  })
  if (snapshot)
    return snapshot.length ? (
      <ReferenceSnapshot cards={snapshot} />
    ) : (
      <p className="brief-muted">
        No references were included in this revision.
      </p>
    )
  if (boards.isLoading) return <p role="status">Loading references…</p>
  if (boards.isError)
    return (
      <p role="alert">
        Could not load references.{' '}
        <button className="brief-link" onClick={() => void boards.refetch()}>
          Retry
        </button>
      </p>
    )
  return (
    <div className="brief-inline-references">
      <div className="brief-dashed">
        <p>Collect references: images, links or Library collections</p>
        {boards.data?.canManage && (
          <button
            className="brief-secondary"
            onClick={() => setAdding((v) => !v)}
          >
            Add references
          </button>
        )}
      </div>
      {adding && boards.data?.canManage && (
        <div className="brief-reference-create">
          <h3>Create a reference board</h3>
          <BoardForm
            projectId={projectId}
            onSaved={(id) => {
              setSelected(id)
              setAdding(false)
            }}
          />
          <ImportLibrary
            projectId={projectId}
            workspaceId={workspaceId}
            onSaved={(id) => {
              setSelected(id)
              setAdding(false)
            }}
          />
        </div>
      )}
      {Boolean(boards.data?.boards.length) && (
        <label>
          Reference board
          <select
            value={board?.id ?? ''}
            onChange={(e) => setSelected(e.target.value)}
          >
            {boards.data?.boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title} · {b.shared_at ? 'Shared' : 'Team only'}
              </option>
            ))}
          </select>
        </label>
      )}
      {board && (
        <>
          <div className="brief-card-heading">
            <h3>{board.title}</h3>
            <span className="brief-muted">
              {board.shared_at ? 'Shared with client' : 'Team only'}
            </span>
          </div>
          {boards.data?.canManage && (
            <BoardShare projectId={projectId} board={board} />
          )}
          {boards.data?.canContribute && (
            <AddReference
              key={board.id}
              boardId={board.id}
              projectId={projectId}
              open={params.get('add') === '1'}
            />
          )}
          {cards.isLoading ? (
            <p role="status">Loading board…</p>
          ) : cards.isError ? (
            <p role="alert">
              Could not load the board.{' '}
              <button
                className="brief-link"
                onClick={() => void cards.refetch()}
              >
                Retry
              </button>
            </p>
          ) : (
            <div className="brief-reference-grid">
              {cards.data?.pages
                .flatMap((p) => p.cards)
                .map((card) => (
                  <ReferenceCardView
                    key={card.id}
                    card={card}
                    projectId={projectId}
                    canManage={Boolean(boards.data?.canManage)}
                    canContribute={Boolean(boards.data?.canContribute)}
                    shared={Boolean(board.shared_at)}
                    onUploading={(busy) => activity(busy ? 1 : -1)}
                  />
                ))}
            </div>
          )}
          {cards.hasNextPage && (
            <button
              className="brief-secondary"
              onClick={() => void cards.fetchNextPage()}
              disabled={cards.isFetchingNextPage}
            >
              Load more references
            </button>
          )}
        </>
      )}
    </div>
  )
}
import {
  usePlanningAction,
  type ReferenceBoard,
} from '@/features/planning/queries'
function BoardShare({
  projectId,
  board,
}: {
  projectId: string
  board: ReferenceBoard
}) {
  const action = usePlanningAction(projectId),
    saving = useContext(ReferenceSaving),
    unsaved = useContext(ReferenceUnsaved)
  return (
    <div>
      {!board.shared_at && (
        <button
          className="brief-link"
          disabled={action.busy || saving || unsaved}
          onClick={() =>
            void action.run('share_reference_board', {
              p_board_id: board.id,
              p_expected_version: board.edit_version,
            })
          }
        >
          Share board with client
        </button>
      )}
      {action.error && <p role="alert">{action.error}</p>}
    </div>
  )
}
