import type { ProjectSummary } from './hub'

export type StudioEvent = ProjectSummary['activity'][number] & {
  projectId: string
  project: string
  workspace: string | null
  shared: ProjectSummary['shared']
}

const activityActions: Record<string, string> = {
  'project.created': 'created project',
  'project.updated': 'updated project',
  'project.archived': 'archived project',
  'project.closed': 'closed project',
  'project.reopened': 'reopened project',
  'project.participant.added': 'added project participant',
  'project.participant.removed': 'removed project participant',
  'project.participant.role_changed': 'changed project access for participant',
  'brief.saved': 'updated brief',
  'brief.submitted': 'submitted brief',
  'brief.agreement_requested': 'requested agreement on brief',
  'brief.reviewed': 'reviewed brief',
  'brief.approver_responded': 'responded to brief',
  'brief.agreed': 'agreed to brief',
  'brief.changes_requested': 'requested changes to brief',
  'proposal.saved': 'updated proposal',
  'proposal.submitted': 'submitted proposal',
  'proposal.acceptance_requested': 'requested acceptance of proposal',
  'proposal.accepted': 'accepted proposal',
  'proposal.changes_requested': 'requested changes to proposal',
  'design.feedback_addressed': 'addressed feedback on design',
  'design.feedback_verified': 'verified a correction to design',
  'design.feedback_reopened': 'reopened feedback on design',
  'design.internal_review_requested': 'requested internal review of design',
  'design.internal_review_decided': 'recorded an internal review of design',
  'asset.created': 'created design',
  'asset.updated': 'updated design',
  'asset.archived': 'archived design',
  'version.created': 'started design',
  'version.published': 'published design',
  'review.created': 'requested review of design',
  'review.completed': 'completed review of design',
  'approval.approved': 'approved design',
  'approval.rejected': 'requested changes to design',
  'approval.cancelled': 'cancelled approval request',
  'approval.responded': 'responded to approval request',
  'release.created': 'created release',
  'release.released': 'issued release',
  'release.published': 'issued release',
  'release.withdrawn': 'withdrew release',
  'comment.created': 'commented on design',
  'annotation.created': 'added a note to design',
  'stakeholder.invited': 'invited stakeholder',
}

function displaySubject(event: StudioEvent) {
  const subject = event.subject?.trim()
  const recordId = /^(?:[a-z_]+:)?[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
  return subject && subject !== event.eventType && !recordId.test(subject) &&
    !/^[a-z]+(?:_[a-z]+)+$/.test(subject) &&
    !/^(project|approval|approved|rejected|cancelled)$/i.test(subject) ? subject : ''
}

function describe(event: StudioEvent): { action: string; object: string; suffix?: string } {
  const subject = displaySubject(event)
  if (event.eventType === 'approval.sent' || event.eventType === 'approval.requested') {
    const revision = subject.match(/\bV(\d+)\b/i)?.[1]
    if (revision) {
      const names = new Set(event.shared.filter((version) => version.revision === Number(revision))
        .map((version) => version.name))
      if (names.size === 1) {
        return { action: 'requested sign-off on design ', object: [...names][0], suffix: ' V' + revision }
      }
      return { action: 'requested sign-off on design ', object: 'V' + revision }
    }
    const name = subject.replace(/(?:^|\s+)(?:design\s+)?(?:sign[- ]off|approval)$/i, '').trim()
    return name && name !== event.project
      ? { action: 'requested sign-off on design ', object: name }
      : { action: 'requested sign-off for project ', object: event.project }
  }
  if (event.eventType === 'project.updated' && subject !== event.project && (
    /^v\d+$/i.test(subject) || event.shared.some((version) => version.name === subject)
  )) {
    return { action: 'updated design ', object: subject }
  }
  if (event.eventType === 'project.updated' && subject && subject !== event.project) {
    return { action: 'updated details for project ', object: event.project }
  }
  const action = activityActions[event.eventType] ??
    (/^(asset|design|version)\./.test(event.eventType) ? 'updated design' : 'updated project')
  return subject ? { action: action + ' ', object: subject }
    : action.endsWith(' project') ? { action: action + ' ', object: event.project }
    : { action: action + ' for project ', object: event.project }
}

export function groupStudioActivity(events: StudioEvent[]) {
  const groups: {
    key: string
    event: StudioEvent
    detail: ReturnType<typeof describe>
    count: number
  }[] = []
  for (const event of events) {
    const detail = describe(event)
    const key = JSON.stringify([
      event.projectId,
      event.actor,
      detail.action,
      event.subject?.trim() ?? null,
      detail.object,
      detail.suffix,
    ])
    const previous = groups.at(-1)
    if (previous?.key === key && Date.parse(previous.event.at) - Date.parse(event.at) < 86_400_000) {
      previous.count += 1
    } else {
      groups.push({ key, event, detail, count: 1 })
    }
  }
  return groups
}
