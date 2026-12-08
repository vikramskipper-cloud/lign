import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { Skeleton, SkeletonCircle, SkeletonPill } from '@/ui/skeleton'
import './overview-skeleton.css'

const showDelay = 200
const minimumVisible = 300

export function useOverviewSkeleton(pending: boolean, failed = false) {
  const shownAt = useRef(0)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (failed) {
      shownAt.current = 0
      setVisible(false)
      return
    }
    if (pending && !visible) {
      const timer = window.setTimeout(() => {
        shownAt.current = performance.now()
        setVisible(true)
      }, showDelay)
      return () => window.clearTimeout(timer)
    }
    if (!pending && visible) {
      const timer = window.setTimeout(
        () => setVisible(false),
        Math.max(0, minimumVisible - (performance.now() - shownAt.current)),
      )
      return () => window.clearTimeout(timer)
    }
  }, [pending, failed, visible])
  return visible && !failed
}

export function useSlowOverview(pending: boolean) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!pending) {
      setSlow(false)
      return
    }
    const timer = window.setTimeout(() => setSlow(true), 10_000)
    return () => window.clearTimeout(timer)
  }, [pending])
  return pending && slow
}

export function useRetryOverviewQuery() {
  const client = useQueryClient()
  const { user } = useSession()
  return (key: string, scope: readonly unknown[], refetch: () => Promise<unknown>) => {
    void client.cancelQueries({ queryKey: [key, user?.id, ...scope], exact: true })
      .then(() => refetch())
  }
}

function Line({ w, h = 14 }: { w: number; h?: number }) {
  return <Skeleton shimmer style={{ width: w, height: h }} />
}

export function OverviewSummarySkeleton() {
  return <div className="overview-skeleton-summary" aria-hidden="true"><SkeletonCircle size={18} /><Line w={360} h={16} /></div>
}

export function OverviewQueueSkeleton() {
  return (
    <div className="home-card overview-skeleton-queue" aria-hidden="true">
      <div className="home-queue-heading">
        <Line w={140} h={20} />
        <div className="home-tabs">
          {[0, 1, 2].map((i) => <SkeletonPill key={i} w={90} h={20} />)}
        </div>
      </div>
      <ul className="home-task-list">
        {[0, 1].map((i) => (
          <li key={i} className="home-task-row">
            <Skeleton shimmer className="overview-skeleton-tile" />
            <div className="home-task-copy overview-skeleton-lines"><Line w={260} /><Line w={180} h={12} /></div>
            <div className="home-task-action"><SkeletonPill w={110} h={36} /></div>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function OverviewProjectsSkeleton({ scoped }: { scoped: boolean }) {
  return (
    <div aria-hidden="true">
      <div className="home-project-heading overview-skeleton-heading studio-section-heading">
        <Line w={90} h={20} />
        <SkeletonPill w={186} h={32} />
        <Skeleton shimmer className="studio-all-projects" style={{ width: 90, height: 14 }} />
      </div>
      <div className="home-card">
        <div className="home-table-scroll">
          <table className="home-project-table studio-project-table overview-skeleton-table" data-scoped={scoped}>
            <thead><tr>
              {(scoped ? [60, 48, 62, 60] : [60, 66, 48, 62, 60]).map((width, i) => (
                <th key={i}><Line w={width} h={12} /></th>
              ))}
            </tr></thead>
            <tbody>
              {[0, 1, 2].map((i) => (
                <tr key={i}>
                  <td><Line w={120} /></td>
                  {!scoped && <td><Line w={80} /></td>}
                  <td>
                    <div className="studio-stage">
                      <div className="studio-stage-bar">{[0, 1, 2, 3].map((part) => <Skeleton shimmer key={part} />)}</div>
                      <Line w={48} h={12} />
                    </div>
                  </td>
                  <td><SkeletonPill w={64} h={22} /></td>
                  <td><Line w={72} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

export function OverviewWorkspaceSkeleton() {
  return (
    <div className="home-card workspace-overview-card" aria-hidden="true">
      <Line w={100} h={20} />
      <dl>
        <div><dt><Line w={40} h={12} /></dt><dd><Line w={110} /></dd></div>
        <div><dt><Line w={60} h={12} /></dt><dd>
          <div className="overview-skeleton-avatars">{[0, 1, 2].map((i) => <SkeletonCircle key={i} size={30} />)}</div>
        </dd></div>
      </dl>
      <div className="workspace-overview-actions"><SkeletonPill w={110} h={36} /><SkeletonPill w={110} h={36} /></div>
    </div>
  )
}

export function OverviewActivitySkeleton() {
  return (
    <div className="studio-activity" aria-hidden="true">
      <div className="home-project-heading overview-skeleton-heading"><Line w={140} h={20} /><Line w={50} /></div>
      <div className="home-card">
        <ul className="studio-activity-list">
          {[0, 1, 2, 3].map((i) => (
            <li key={i}>
              <SkeletonCircle size={28} />
              <div className="overview-skeleton-lines"><Line w={220} /><Line w={140} h={12} /></div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

export function OverviewRetry({ section, retry }: { section?: string; retry: () => void }) {
  return (
    <div className="home-card overview-retry">
      <p role={section ? 'alert' : undefined}>{section ? `Couldn't load ${section}.` : 'Still loading…'}</p>
      <button type="button" className="home-retry" onClick={retry}>Retry</button>
    </div>
  )
}
