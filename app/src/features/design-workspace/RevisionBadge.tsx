import { Badge } from '@/ui/badge'
import type { VersionStatus } from './queries'

export function RevisionBadge({ status, latest }: { status: VersionStatus; latest: boolean }) {
  switch (status) {
    case 'draft':
      return <Badge variant="outline">{latest ? 'Working draft' : 'Older draft'}</Badge>
    case 'published':
      return <Badge>Published</Badge>
    case 'superseded':
      return <Badge>Superseded</Badge>
    case 'deprecated':
      return <Badge variant="warning">Retired revision</Badge>
  }
}
