import { Link } from 'react-router'
import { Package, Clock } from 'lucide-react'
import { Card } from '@/ui/card'
import { Badge } from '@/ui/badge'
import { packageLabel } from './packageLabels'
import { relative, absolute } from '@/lib/formatDate'
import type { ReleaseDashboardRow } from './queries'

export function ReleaseCard({ row }: { row: ReleaseDashboardRow }) {
  const url = `/workspace/${row.out_workspace_id}/project/${row.out_project_id}/release/${row.out_release_id}`
  const primaryDate =
    row.out_released_at ?? row.out_withdrawn_at ?? row.out_updated_at
  return (
    <Card className="p-4 transition-colors hover:border-[var(--color-border-strong)]">
      <Link to={url} className="flex flex-col gap-2 outline-none">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2">
              {row.out_code && (
                <span className="rounded bg-[var(--color-surface-2)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--color-text-muted)]">
                  {row.out_code}
                </span>
              )}
              <span className="truncate text-sm font-semibold text-[var(--color-text)]">
                {row.out_name}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-[var(--color-text-muted)]">
              {row.out_channel && (
                <span className="truncate">
                  {row.out_channel}
                </span>
              )}
              <span className="inline-flex items-center gap-1">
                <Package className="h-3 w-3" />
                {row.out_item_count} item{row.out_item_count === 1 ? '' : 's'}
              </span>
            </div>
          </div>
          <div className="flex flex-col items-end gap-1">
            <Badge variant={row.out_status === 'released' ? 'success' : 'neutral'}>{packageLabel(row.out_release_type, row.out_status)}</Badge>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--color-text-subtle)]">
          {primaryDate && (
            <span className="inline-flex items-center gap-1" title={absolute(primaryDate)}>
              <Clock className="h-3.5 w-3.5" />
              {row.out_status === 'released'
                ? `issued ${relative(primaryDate)}`
                : row.out_status === 'withdrawn'
                  ? `withdrawn ${relative(primaryDate)}`
                  : `updated ${relative(primaryDate)}`}
            </span>
          )}
          {row.out_project_name && (
            <>
              <span aria-hidden>·</span>
              <span className="truncate">{row.out_project_name}</span>
            </>
          )}
        </div>
      </Link>
    </Card>
  )
}
