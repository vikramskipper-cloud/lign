import { ChevronDown } from 'lucide-react'
import { Button } from '@/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu'

export type CommentFilter =
  'all' | 'unresolved' | 'mine' | 'mentions' | 'assigned'

const LABELS: Record<CommentFilter, string> = {
  all: 'All',
  unresolved: 'Unresolved',
  mine: 'Mine',
  mentions: '@ Mentions me',
  assigned: 'Assigned fixes',
}

export function isCommentFilter(value: string | null): value is CommentFilter {
  return value !== null && Object.hasOwn(LABELS, value)
}

export function CommentFilterBar({
  value,
  onChange,
  showAssigned = false,
}: {
  value: CommentFilter
  onChange: (v: CommentFilter) => void
  showAssigned?: boolean
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" size="sm" className="min-h-10">
          {LABELS[value]}
          <ChevronDown className="ml-1 h-3.5 w-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-[10rem]">
        {(Object.keys(LABELS) as CommentFilter[])
          .filter((key) => key !== 'assigned' || showAssigned)
          .map((k) => (
            <DropdownMenuItem key={k} onSelect={() => onChange(k)}>
              {LABELS[k]}
            </DropdownMenuItem>
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
