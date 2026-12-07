import { cn } from '@/lib/cn'
import type { RequirementPriority } from './queries'

const LABELS: Record<RequirementPriority | 'unset', string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  informational: 'Info',
  unset: 'Unset',
}

const STYLES: Record<RequirementPriority | 'unset', string> = {
  critical:
    'text-[var(--color-danger)] bg-[var(--color-danger)]/10 border border-[var(--color-danger)]/30',
  high:
    'text-[var(--color-warning)] bg-[var(--color-warning)]/15 border border-[var(--color-warning)]/30',
  medium:
    'text-[var(--color-state-open)] bg-[var(--color-state-open-bg)] border border-[var(--color-state-open)]/30',
  low:
    'text-[var(--color-text-muted)] bg-[var(--color-surface-2)] border border-[var(--color-border)]',
  informational:
    'text-[var(--color-text-subtle)] bg-[var(--color-surface-2)] border border-[var(--color-border)]',
  unset:
    'text-[var(--color-text-subtle)] bg-[var(--color-surface-2)] border border-dashed border-[var(--color-border)]',
}

interface Props {
  priority: RequirementPriority | null | undefined
  className?: string
}

/** APP 008 §11.8 primitive: priority indicator. */
export function PriorityBadge({ priority, className }: Props) {
  const key = (priority ?? 'unset') as RequirementPriority | 'unset'
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium',
        STYLES[key],
        className,
      )}
      aria-label={`${LABELS[key]} priority`}
    >
      {LABELS[key]}
    </span>
  )
}
