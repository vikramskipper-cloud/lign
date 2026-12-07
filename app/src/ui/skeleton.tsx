import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/cn'
import './skeleton.css'

export function Skeleton({ className, shimmer = false, ...props }: HTMLAttributes<HTMLDivElement> & { shimmer?: boolean }) {
  return (
    <div
      {...props}
      aria-hidden={shimmer || props['aria-hidden']}
      className={cn(shimmer ? 'lign-skeleton' : 'animate-pulse rounded-[var(--radius-sm)] bg-[var(--color-surface-2)]', className)}
    />
  )
}

export function SkeletonCircle({ size }: { size: number }) {
  return <Skeleton shimmer className="lign-skeleton-pill" style={{ width: size, height: size }} />
}

export function SkeletonPill({ w, h }: { w: number; h: number }) {
  return <Skeleton shimmer className="lign-skeleton-pill" style={{ width: w, height: h }} />
}
