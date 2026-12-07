import { cn } from '@/lib/cn'

/**
 * Workflow-state pill (distinct from lifecycle StatusBadge). Reads generic
 * --color-state-* tokens; extended by Reviews / Changes / Requirements as
 * those slices land.
 */
export type WorkflowState =
  | 'open'
  | 'resolved'
  | 'in_progress'
  | 'waiting'
  | 'ready_for_review'
  | 'draft'
  | 'completed'
  | 'cancelled'
  // APP 007 additive
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'expired'
  | 'superseded'
  // APP 008 additive
  | 'active'
  | 'archived'

interface Props {
  state: WorkflowState
  className?: string
  label?: string
}

const LABELS: Record<WorkflowState, string> = {
  open: 'Open',
  resolved: 'Resolved',
  in_progress: 'In progress',
  waiting: 'Waiting',
  ready_for_review: 'Ready for review',
  draft: 'Draft',
  completed: 'Completed',
  cancelled: 'Cancelled',
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  expired: 'Expired',
  superseded: 'Superseded',
  active: 'Active',
  archived: 'Archived',
}

/**
 * Color mapping. Uses generic --color-state-* tokens where defined;
 * ready/draft use neutral tokens (no dedicated state token defined yet);
 * in_progress/waiting fall back to open+warning-like styling using
 * existing tokens (no new tokens introduced by APP 006).
 */
const STYLES: Record<WorkflowState, string> = {
  open:
    'text-[var(--color-state-open)] bg-[var(--color-state-open-bg)] border border-[var(--color-state-open)]/30',
  resolved:
    'text-[var(--color-state-resolved)] bg-[var(--color-state-resolved-bg)] border border-[var(--color-state-resolved)]/30',
  in_progress:
    'text-[var(--color-state-open)] bg-[var(--color-state-open-bg)] border border-[var(--color-state-open)]/30',
  waiting:
    'text-[var(--color-warning)] bg-[var(--color-warning)]/15 border border-[var(--color-warning)]/30',
  ready_for_review:
    'text-[var(--color-text-muted)] bg-[var(--color-surface-2)] border border-[var(--color-border)]',
  draft:
    'text-[var(--color-text-muted)] bg-[var(--color-surface-2)] border border-[var(--color-border)]',
  completed:
    'text-[var(--color-state-resolved)] bg-[var(--color-state-resolved-bg)] border border-[var(--color-state-resolved)]/30',
  cancelled:
    'text-[var(--color-text-muted)] bg-[var(--color-surface-2)] border border-[var(--color-border)]',
  pending:
    'text-[var(--color-state-open)] bg-[var(--color-state-open-bg)] border border-[var(--color-state-open)]/30',
  approved:
    'text-[var(--color-state-resolved)] bg-[var(--color-state-resolved-bg)] border border-[var(--color-state-resolved)]/30',
  rejected:
    'text-[var(--color-danger)] bg-[var(--color-danger)]/10 border border-[var(--color-danger)]/30',
  expired:
    'text-[var(--color-warning)] bg-[var(--color-warning)]/15 border border-[var(--color-warning)]/30',
  superseded:
    'text-[var(--color-text-muted)] bg-[var(--color-surface-2)] border border-[var(--color-border)]',
  active:
    'text-[var(--color-state-open)] bg-[var(--color-state-open-bg)] border border-[var(--color-state-open)]/30',
  archived:
    'text-[var(--color-text-muted)] bg-[var(--color-surface-2)] border border-[var(--color-border)]',
}

export function StateBadge({ state, className, label }: Props) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium',
        STYLES[state],
        className,
      )}
      aria-label={`${label ?? LABELS[state]} state`}
    >
      {label ?? LABELS[state]}
    </span>
  )
}
