import * as React from 'react'
import { cn } from '@/lib/cn'

interface EmptyStateProps {
  icon?: React.ReactNode
  title: string
  description?: string
  action?: React.ReactNode
  className?: string
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-3 rounded-[var(--radius-lg)] border border-dashed border-[var(--color-border)] bg-[var(--color-surface)] px-6 py-16 text-center',
        className,
      )}
    >
      {icon && <div className="text-[var(--color-text-subtle)]">{icon}</div>}
      <div className="space-y-1">
        <h3 className="text-sm font-semibold text-[var(--color-text)]">{title}</h3>
        {description && (
          <p className="mx-auto max-w-md text-sm text-[var(--color-text-muted)]">{description}</p>
        )}
      </div>
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
