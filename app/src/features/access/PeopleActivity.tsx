import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { relative, absolute } from '@/lib/formatDate'
/** Last recorded project activity, not a login timestamp. Existing event RLS applies. */
export function PeopleActivity({
  userId,
  workspaces,
  external,
}: {
  userId: string | null
  workspaces: string[]
  external: boolean
}) {
  const { user } = useSession(),
    ids = [...workspaces].sort()
  const activity = useQuery({
    queryKey: ['people-activity', user?.id, userId, ids],
    enabled: Boolean(user && userId && ids.length),
    staleTime: 60000,
    queryFn: async ({ signal }) => {
      const r = await supabase
        .from('activity_events')
        .select('occurred_at')
        .eq('actor_profile_id', userId!)
        .in('workspace_id', ids)
        .not('project_id', 'is', null)
        .order('occurred_at', { ascending: false })
        .limit(1)
        .abortSignal(signal)
        .maybeSingle()
      if (r.error) throw r.error
      return r.data?.occurred_at ?? null
    },
  })
  if (activity.isError)
    return <span title="Project activity unavailable">—</span>
  if (activity.isLoading && userId)
    return <span aria-label="Loading last activity">—</span>
  return activity.data ? (
    <time
      dateTime={activity.data}
      title={'Last recorded project activity: ' + absolute(activity.data)}
    >
      {relative(activity.data)}
    </time>
  ) : (
    <span title="No recorded activity on the projects visible here">
      {external ? 'Not yet' : '—'}
    </span>
  )
}
