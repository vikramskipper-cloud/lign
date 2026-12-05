import { Badge } from '@/ui/badge'
import type { ApprovalStatus } from './queries'

export function ApprovalStatusBadge({ status }: { status: ApprovalStatus }) {
  switch (status) {
    case 'draft':
      return <Badge variant="outline">Approval request draft</Badge>
    case 'pending':
    case 'in_progress':
      return <Badge variant="warning">Awaiting client sign-off</Badge>
    case 'approved':
      return <Badge variant="success">Client approved</Badge>
    case 'rejected':
      return <Badge variant="warning">Changes requested</Badge>
    case 'superseded':
      return <Badge>Request superseded</Badge>
    case 'expired':
      return <Badge>Request expired</Badge>
    case 'cancelled':
      return <Badge>Request cancelled</Badge>
  }
}
