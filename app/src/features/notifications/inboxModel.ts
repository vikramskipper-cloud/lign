import type { InboxFilters, Notification } from './types'
export const inboxTabs = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'mentions', label: 'Mentions' },
] as const
export type UpdateTab = (typeof inboxTabs)[number]['id']
export const updateTypes = [
  { id: 'approvals', label: 'Approvals & releases' },
  { id: 'reviews', label: 'Reviews & comments' },
  { id: 'changes', label: 'Changes' },
  { id: 'messages', label: 'Message mentions' },
  { id: 'deadlines', label: 'Deadlines' },
  { id: 'people', label: 'People & invitations' },
] as const
export const dateOptions = [
  { id: 'any', label: 'Any time' },
  { id: 'today', label: 'Today' },
  { id: '7', label: 'Last 7 days' },
  { id: '30', label: 'Last 30 days' },
  { id: 'custom', label: 'Custom range…' },
] as const
export interface UpdateFilters {
  project: string
  type: string
  date: string
  from: string
  to: string
  high: boolean
  workspace: string
}
export function readUpdateFilters(params: URLSearchParams): UpdateFilters {
  return {
    project: params.get('project') ?? '',
    type: updateTypes.some((t) => t.id === params.get('type'))
      ? params.get('type')!
      : '',
    date: dateOptions.some((t) => t.id === params.get('date'))
      ? params.get('date')!
      : 'any',
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    high: params.get('high') === '1',
    workspace: params.get('workspace') ?? params.get('ws') ?? '',
  }
}
export function activeUpdateFilters(f: UpdateFilters) {
  return (
    Number(Boolean(f.project)) +
    Number(Boolean(f.type)) +
    Number(
      f.date !== 'any' && (f.date !== 'custom' || Boolean(f.from || f.to)),
    ) +
    Number(f.high) +
    Number(Boolean(f.workspace))
  )
}
export const updateFilterKeys = [
  'project',
  'type',
  'date',
  'from',
  'to',
  'high',
  'workspace',
  'ws',
  'category',
  'priority',
  'source',
  'dateFrom',
  'dateTo',
  'date_from',
  'date_to',
]
function day(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [y, m, d] = value.split('-').map(Number),
    date = new Date(y, m - 1, d)
  return date.getFullYear() === y &&
    date.getMonth() === m - 1 &&
    date.getDate() === d
    ? date
    : null
}
export function updateDateRange(
  f: UpdateFilters,
  now: Date,
): { filters: InboxFilters; error: string | null } {
  const filters: InboxFilters = f.high
      ? { priority: ['critical', 'high'] }
      : {},
    start = new Date(now.getFullYear(), now.getMonth(), now.getDate()),
    end = new Date(start)
  end.setDate(end.getDate() + 1)
  end.setMilliseconds(-1)
  if (f.date === 'any') return { filters, error: null }
  if (f.date === 'custom') {
    const from = f.from ? day(f.from) : null,
      to = f.to ? day(f.to) : null
    if ((f.from && !from) || (f.to && !to))
      return { filters, error: 'Enter valid dates for this range.' }
    if (from && to && from > to)
      return {
        filters,
        error: 'The end date must be on or after the start date.',
      }
    if (from) filters.dateFrom = from.toISOString()
    if (to) {
      to.setDate(to.getDate() + 1)
      to.setMilliseconds(-1)
      filters.dateTo = to.toISOString().replace('.999Z', '.999999Z')
    }
  } else {
    if (f.date === '7') start.setDate(start.getDate() - 6)
    if (f.date === '30') start.setDate(start.getDate() - 29)
    filters.dateFrom = start.toISOString()
    filters.dateTo = end.toISOString().replace('.999Z', '.999999Z')
  }
  return { filters, error: null }
}
export function matchesUpdate(n: Notification, f: UpdateFilters) {
  if (f.project && n.project_id !== f.project) return false
  const source = n.event_type.split('.')[0]
  switch (f.type) {
    case 'approvals':
      return (
        ['approval', 'release'].includes(source) ||
        n.category === 'governance_state_change'
      )
    case 'reviews':
      return (
        ['review', 'comment', 'annotation', 'design'].includes(source) ||
        (n.category === 'mentions' && source !== 'chat')
      )
    case 'messages':
      return source === 'chat'
    case 'changes':
      return ['change', 'requirement'].includes(source)
    case 'deadlines':
      return n.category === 'deadlines'
    case 'people':
      return (
        ['stakeholder', 'invitation', 'workspace'].includes(source) ||
        n.event_type.startsWith('project.participant.')
      )
    default:
      return true
  }
}
export function updateGroup(createdAt: string, now: Date) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()),
    week = new Date(today)
  week.setDate(week.getDate() - ((week.getDay() + 6) % 7))
  const date = new Date(createdAt)
  return date >= today ? 'Today' : date >= week ? 'This week' : 'Earlier'
}
export function updateTypeLabel(n: Notification) {
  if (n.event_type === 'chat.mentioned') return 'Message'
  if (n.category === 'mentions') return 'Mention'
  if (n.category === 'deadlines') return 'Deadline'
  if (n.event_type.startsWith('project.participant.')) return 'People'
  const labels: Record<string, string> = {
    approval: 'Approval',
    release: 'Release',
    review: 'Review',
    comment: 'Comment',
    annotation: 'Design note',
    change: 'Change',
    requirement: 'Requirement',
    stakeholder: 'People',
    invitation: 'Invitation',
    workspace: 'Workspace update',
    project: 'Project update',
    design: 'Design review',
    version: 'Design update',
    asset: 'Design file',
    brief: 'Project brief',
    proposal: 'Design proposal',
    deliverable: 'Consultant submission',
    library: 'Library update',
  }
  return (
    labels[n.event_type.split('.')[0]] ??
    (n.category === 'governance_state_change'
      ? 'Decision update'
      : 'Project update')
  )
}
const verbs: Record<string, string> = {
  'design.discussion_mentioned': 'mentioned you in',
  'chat.mentioned': 'mentioned you in',
  'review.opened': 'requested a review of',
  'review.completed': 'completed',
  'review.cancelled': 'cancelled',
  'review.reviewer_responded': 'responded to',
  'approval.requested': 'requested approval for',
  'approval.sent': 'requested approval for',
  'approval.responded': 'responded to',
  'approval.approved': 'approved',
  'approval.rejected': 'rejected',
  'approval.expired': 'recorded the expiry of',
  'approval.cancelled': 'cancelled',
  'comment.mentioned': 'mentioned you in',
  'comment.created': 'commented on',
  'annotation.resolved': 'resolved',
  'change.created': 'proposed',
  'change.accepted': 'accepted',
  'change.rejected': 'rejected',
  'change.withdrawn': 'withdrew',
  'release.published': 'released',
  'release.released': 'released',
  'release.withdrawn': 'withdrew',
  'asset.archived': 'archived',
  'asset.unarchived': 'restored',
  'project.archived': 'archived',
  'project.unarchived': 'restored',
  'project.participant.added': 'added a participant to',
  'project.participant.removed': 'removed a participant from',
  'project.participant.role_changed': 'updated access to',
  'workspace.member.activated': 'updated access for',
  'workspace.member.role_changed': 'updated access for',
  'workspace.member.removed': 'removed access for',
  'workspace.invitation.accepted': 'accepted an invitation for',
  'invitation.expired': 'recorded an expired invitation for',
  'stakeholder.revoked': 'removed access for',
  'design.internal_review_requested': 'submitted',
  'design.internal_review_decided': 'reviewed',
  'version.published': 'published',
  'deliverable.submitted': 'submitted',
  'requirement.created': 'added',
  'requirement.edited': 'updated',
  'requirement.superseded': 'replaced',
  'requirement.archived': 'archived',
}
const enumLabels = new Set([
  'annotation',
  'informational',
  'critical',
  'high',
  'medium',
  'low',
  'assigned_to_me',
  'mentions',
  'system',
  'deadlines',
  'governance_state_change',
])
export function updateSentence(n: Notification) {
  const actor = n.payload?.actor_display_name?.trim() || 'LIGN',
    label = n.subject_label?.trim() || n.payload?.subject_label?.trim()
  const fallback =
    n.category === 'mentions'
      ? n.event_type.startsWith('annotation.')
        ? 'design note'
        : 'comment'
      : updateTypeLabel(n).toLowerCase()
  const raw =
    label &&
    (enumLabels.has(label) ||
      [
        n.notification_type,
        n.event_type,
        n.category,
        n.priority,
        n.subject_kind,
      ].includes(label))
  const object =
    label && !raw
      ? label
      : `${/^[aeiou]/.test(fallback) ? 'an' : 'a'} ${fallback}`
  const verb =
    n.category === 'deadlines'
      ? 'flagged a deadline for'
      : (verbs[n.event_type] ??
        (n.category === 'mentions' ? 'mentioned you in' : 'updated'))
  return `${actor} ${verb} ${object}${n.event_type === 'design.internal_review_requested' ? ' for internal review' : ''}`
}
export function actorInitials(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0])
      .join('')
      .toUpperCase() || 'L'
  )
}
export function updateHref(n: Notification, orgId: string) {
  const dl = n.payload?.deep_link,
    id = dl?.id,
    kind = dl?.kind,
    known = [
      'version',
      'review',
      'reviewer',
      'approval',
      'approver',
      'comment',
      'annotation',
      'requirement',
      'release',
    ]
  if (kind === 'chat_message' && id) {
    const params = new URLSearchParams({ org: orgId, workspace: n.workspace_id, message: id })
    if (n.project_id) params.set('project', n.project_id)
    return `/messages?${params}`
  }
  if (id && kind && known.includes(kind))
    return `/deep/${kind}/${encodeURIComponent(id)}`
  if (n.project_id)
    return `/workspace/${encodeURIComponent(n.workspace_id)}/project/${encodeURIComponent(n.project_id)}/overview`
  if (kind === 'workspace')
    return `/projects?org=${encodeURIComponent(orgId)}&workspace=${encodeURIComponent(n.workspace_id)}`
  return `/notifications?org=${encodeURIComponent(orgId)}&highlight=${encodeURIComponent(n.id)}`
}
