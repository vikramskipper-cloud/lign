import { Link } from 'react-router'
import { lazy, Suspense, useState } from 'react'
const CreateRequirementDialog = lazy(() =>
  import('@/features/requirements/CreateRequirementDialog').then((m) => ({
    default: m.CreateRequirementDialog,
  })),
)
import { useInfiniteQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import type {
  DashboardCursor,
  DashboardPage,
} from '@/features/requirements/queries'
export default function BriefTrackedRequirements({
  projectId,
  workspaceId,
  enabled,
  canCreate,
}: {
  projectId: string
  workspaceId: string
  enabled: boolean
  canCreate: boolean
}) {
  const { user } = useSession()
  const [compose, setCompose] = useState(false)
  const query = useInfiniteQuery({
    queryKey: ['brief-tracked-requirements', user?.id, projectId],
    enabled: enabled && Boolean(user),
    initialPageParam: null as DashboardCursor | null,
    queryFn: async ({ pageParam }) => {
      const r = await supabase.rpc('list_requirements_dashboard', {
        p_ws_id: workspaceId,
        p_proj_id: projectId,
        p_view: 'all_active',
        p_limit: 50,
        p_cursor_updated_at: pageParam?.updated_at ?? null,
        p_cursor_id: pageParam?.id ?? null,
      })
      if (r.error) throw r.error
      return r.data as DashboardPage
    },
    getNextPageParam: (p) => p.next_cursor ?? undefined,
  })
  if (!enabled) return null
  if (query.isError)
    return (
      <p role="alert">
        Could not load tracked requirements.{' '}
        <button className="brief-link" onClick={() => void query.refetch()}>
          Retry
        </button>
      </p>
    )
  const rows = query.data?.pages.flatMap((p) => p.rows) ?? []
  if (!rows.length && !canCreate) return null
  return (
    <div className="brief-tracked">
      <div className="brief-card-heading">
        <h3>Tracked requirements</h3>
        {canCreate && (
          <button className="brief-link" onClick={() => setCompose(true)}>
            Add requirement
          </button>
        )}
      </div>
      <p className="brief-muted">
        Delivery checks created from agreed scope. Open an item to update its
        checks or status.
      </p>
      {rows.map((r) => (
        <div className="brief-tracked-row" key={r.requirement_id}>
          <Link
            className="brief-link"
            to={`/workspace/${workspaceId}/project/${projectId}/requirement/${r.requirement_id}`}
          >
            {r.code} · {r.title}
          </Link>
          <span className="brief-muted">
            {r.status.charAt(0).toUpperCase() + r.status.slice(1)}
          </span>
        </div>
      ))}
      {compose && (
        <Suspense fallback={<p role="status">Loading requirement editor…</p>}>
          <CreateRequirementDialog
            workspaceId={workspaceId}
            projectId={projectId}
            open={compose}
            onOpenChange={(open) => {
              setCompose(open)
              if (!open) void query.refetch()
            }}
          />
        </Suspense>
      )}
      {query.hasNextPage && (
        <button
          className="brief-secondary"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          Load more requirements
        </button>
      )}
    </div>
  )
}
