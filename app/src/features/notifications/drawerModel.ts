import type { Notification } from './types'

export const notificationTypes = [
  ['mentions', 'Mentions'],
  ['reviews', 'Reviews'],
  ['approvals', 'Approvals'],
  ['assignments', 'Assignments'],
  ['invitations', 'Invitations'],
] as const
export type DrawerType = (typeof notificationTypes)[number][0]

export interface DrawerNotification extends Notification {
  kind: DrawerType
  project_name: string
  object_name: string
  version_id: string | null
  version_number: number | null
  outcome: string | null
  excerpt: string | null
  ids: string[]
  versions: number[]
  unread: boolean
  action_required?: boolean
}

const assigned = new Set([
  'review.opened', 'review.participant_added', 'design.internal_review_requested',
  'approval.sent', 'approval.requested', 'brief.submit', 'brief.request_agreement',
  'proposal.submit', 'proposal.request_acceptance',
])
export const needsAction = (row: DrawerNotification) =>
  row.action_required ?? (row.kind === 'assignments' || assigned.has(row.event_type))

export type SentencePart = string | { bold: string }
const bold = (value: string): SentencePart => ({ bold: value })

export function notificationActor(row: DrawerNotification) {
  const raw = row.payload?.actor_display_name?.trim()
  const prefix = row.project_name ? row.project_name + ' ' : ''
  const actor = raw && prefix && raw.toLowerCase().startsWith(prefix.toLowerCase())
    ? raw.slice(prefix.length).trim()
    : raw
  return actor && !/^(system|lign)$/i.test(actor) ? actor : null
}

export function notificationSentence(row: DrawerNotification): SentencePart[] {
  const actor = notificationActor(row)
  const object = row.object_name?.trim()
  const name = bold(object && !/^(approved|rejected|accepted|changes requested|system)$/i.test(object) ? object : row.project_name || 'your project')
  const versions = row.versions.length ? row.versions : row.version_number ? [row.version_number] : []
  const versionText = versions.map((version) => 'V' + version).join(', ')
  const version = versionText ? [' ', bold(versionText)] : []
  if (row.event_type === 'crm.enquiry_assigned') return ['You were assigned the enquiry ', name]
  if (row.event_type === 'crm.enquiry_received') return ['New website enquiry ', name]
  if (row.event_type === 'crm.follow_up_due') return ['Follow-up due today for ', name]
  if (row.notification_type === 'approval.reminder') return ['Reminder to approve ', name, ...version]
  const type = row.event_type.startsWith('brief.') ? 'brief'
    : row.event_type.startsWith('proposal.') ? 'proposal' : 'design'
  const past = row.outcome?.toLowerCase().replaceAll('_', ' ') ?? ''
  const changes = /request.*chang|reject|declin/.test(past) || /changes_requested|rejected/.test(row.event_type)
  const approved = /^(approve|approved|agree|agreed|accept|accepted)$/.test(past)
    || /\.(approved|agreed|accepted)$/.test(row.event_type)
  const who = actor ? bold(actor) : bold('LIGN')

  if (row.kind === 'mentions') return [who, ' mentioned you on ', name]
  if (row.kind === 'invitations') return actor ? [who, ' invited you to ', name] : ['You were invited to ', name]
  if (row.event_type === 'brief.assigned') return [who, ' assigned you ', name, ' on ', bold(row.project_name)]
  if (row.kind === 'assignments') return ['You were made lead of ', bold(row.project_name || row.object_name)]
  if (changes || approved) {
    if (actor) return [who, changes ? ' requested changes on ' : ' approved ', type + ' ', name, ...version]
    return [type[0].toUpperCase() + type.slice(1) + ' ', name, ...version, changes ? ' needs changes' : ' was approved']
  }
  if (assigned.has(row.event_type)) {
    if (row.kind === 'reviews') {
      return versionText
        ? [who, ' submitted ', bold(versionText), ' of ', name, ' for your review']
        : [who, ' submitted ', type + ' ', name, ' for your review']
    }
    return [who, ' asked you to approve ', type + ' ', name, ...version]
  }
  if (row.event_type.startsWith('comment.')) return [who, ' commented on ', type + ' ', name, ...version]
  if (row.event_type === 'approval.responded') return [who, ' responded to the approval for ', name, ...version]
  return [who, ' reviewed ', type + ' ', name, ...version]
}

export function notificationGroup(createdAt: string, now: Date) {
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  const week = new Date(today)
  week.setDate(today.getDate() - (today.getDay() + 6) % 7)
  const date = new Date(createdAt)
  return date >= today ? 'Today' : date >= yesterday ? 'Yesterday' : date >= week ? 'This week' : 'Earlier'
}

export function notificationHref(row: DrawerNotification, org: string | null) {
  const project = row.project_id && `/workspace/${row.workspace_id}/project/${row.project_id}`
  const link = row.payload?.deep_link
  const query = new URLSearchParams(org ? { org } : {})
  if (link?.kind === 'crm_enquiry' && link.id) return `/crm/enquiries/${encodeURIComponent(link.id)}${query.size ? '?' + query : ''}`
  if (link?.kind === 'chat_message' && link.id) {
    query.set('workspace', row.workspace_id)
    query.set('message', link.id)
    if (row.project_id) query.set('project', row.project_id)
    return `/messages?${query}`
  }
  if (row.kind === 'invitations' && row.notification_type === 'drawer.invitation') return '/shared-projects'
  if (project && (link?.kind === 'brief' || row.event_type.startsWith('brief.'))) {
    if (row.event_type === 'brief.mentioned') query.set('step', 'open-questions')
    if (row.event_type === 'brief.assigned') query.set('step', 'requirements')
    return project + '/brief' + (query.size ? '?' + query : '')
  }
  if (project && (link?.kind === 'proposal' || row.event_type.startsWith('proposal.'))) return project + '/proposal'
  if (row.kind === 'invitations' || row.kind === 'assignments') {
    if (project) return project + '/overview'
    query.set('workspace', row.workspace_id)
    return '/projects?' + query
  }
  if (link?.id && ['version', 'review', 'reviewer', 'approval', 'approver', 'comment', 'annotation'].includes(link.kind)) {
    return `/deep/${link.kind}/${encodeURIComponent(link.id)}`
  }
  if (row.version_id) return '/deep/version/' + encodeURIComponent(row.version_id)
  return project ? project + '/overview' : '/projects?' + query
}
