import { profileInitials } from '@/lib/profileInitials'
import { Link, useSearchParams } from 'react-router'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogHeader,
  DialogCloseFooter,
} from '@/ui/dialog'
import { relative, absolute } from '@/lib/formatDate'
import { projectActivitySentence } from './projectOverviewModel'
import type { ProjectSummary } from '@/features/oversight/hub'
type Event = ProjectSummary['activity'][number]
function Events({ events, enquiryTitle }: { events: Event[]; enquiryTitle?: string }) {
  return (
    <ul className="project-activity-list">
      {events.map((event) => (
        <li key={event.id}>
          <span className="project-person-avatar" aria-hidden="true">
            {profileInitials(event.actor)}
          </span>
          <p>{event.eventType === 'crm.enquiry_converted' ? (enquiryTitle ? `${event.actor} converted enquiry ${enquiryTitle} to this project` : `${event.actor} converted an enquiry to this project`) : projectActivitySentence(event)}</p>
          <time dateTime={event.at} title={absolute(event.at)}>
            {relative(event.at)}
          </time>
        </li>
      ))}
    </ul>
  )
}
export function ProjectActivity({
  events,
  projectId,
  enquiryTitle,
  base,
}: {
  events: Event[]
  projectId: string
  enquiryTitle?: string
  base: string
}) {
  const [params, setParams] = useSearchParams(),
    open = params.get('activity') === 'all',
    { user } = useSession()
  const query = useInfiniteQuery({
    queryKey: ['project-activity-history', user?.id, projectId],
    enabled: Boolean(user && open),
    initialPageParam: null as { at: string; id: string } | null,
    queryFn: async ({ pageParam, signal }) => {
      let q = supabase
        .from('activity_events')
        .select(
          'id,event_type,subject_label,occurred_at,actor:profiles!activity_events_actor_profile_id_fkey(display_name)',
        )
        .eq('project_id', projectId)
        .order('occurred_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(50)
        .abortSignal(signal)
      if (pageParam)
        q = q.or(
          `occurred_at.lt.${pageParam.at},and(occurred_at.eq.${pageParam.at},id.lt.${pageParam.id})`,
        )
      const r = await q
      if (r.error) throw r.error
      const rows = r.data as unknown as {
        id: string
        event_type: string
        subject_label: string | null
        occurred_at: string
        actor: { display_name: string } | null
      }[]
      return {
        events: rows.map((e) => ({
          id: e.id,
          eventType: e.event_type,
          subject: e.subject_label,
          at: e.occurred_at,
          actor: e.actor?.display_name ?? 'LIGN',
        })),
        cursor:
          rows.length === 50
            ? {
                at: rows[rows.length - 1].occurred_at,
                id: rows[rows.length - 1].id,
              }
            : null,
      }
    },
    getNextPageParam: (last) => last.cursor ?? undefined,
  })
  const close = () =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old)
        next.delete('activity')
        return next
      },
      { replace: true },
    )
  return (
    <section className="project-card" aria-label="Project activity">
      <div className="project-card-heading">
        <h2>Activity</h2>
        <Link className="project-text" to={base + 'overview?activity=all'}>
          View all
        </Link>
      </div>
      {events.length ? (
        <Events enquiryTitle={enquiryTitle} events={events.slice(0, 5)} />
      ) : (
        <p className="project-muted">Project updates will appear here.</p>
      )}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!value) close()
        }}
      >
        <DialogContent
          size="lg"
          className="lign-warm project-dialog project-activity-dialog"
        >
          <DialogHeader>
            <DialogTitle>Project activity</DialogTitle>
            <DialogDescription>
              Updates from the project, newest first.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {query.isLoading ? (
              <p role="status">Loading activity…</p>
            ) : query.isError ? (
              <p role="alert">
                Could not load activity.{' '}
                <button className="project-text" onClick={() => void query.refetch()}>
                  Retry
                </button>
              </p>
            ) : (
              <>
                <Events
                  enquiryTitle={enquiryTitle}
                  events={Array.from(
                    new Map(
                      query.data?.pages
                        .flatMap((p) => p.events)
                        .map((e) => [e.id, e]) ?? [],
                    ).values(),
                  )}
                />
                {query.hasNextPage && (
                  <button
                    className="project-text"
                    disabled={query.isFetchingNextPage}
                    onClick={() => void query.fetchNextPage()}
                  >
                    Load more
                  </button>
                )}
              </>
            )}
          </DialogBody>
          <DialogCloseFooter />
        </DialogContent>
      </Dialog>
    </section>
  )
}
