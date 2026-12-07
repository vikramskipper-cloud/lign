import {
  orderAttention,
  type AttentionItem,
  type ProjectSummary,
} from '@/features/oversight/hub'
export interface ProjectJourney {
  briefReady: boolean
  designReady: boolean
  briefFullyAgreed?: boolean
}
export const stageLabels = [
  'Brief agreed',
  'Proposal accepted',
  'Design signed off',
  'Delivered',
]
export function agreedScopeProgress(
  tally: { total: number; signedOff: number } | null,
  issued: number | null,
) {
  const designApproved = Boolean(tally && tally.total > 0 && tally.signedOff === tally.total)
  return {
    designApproved,
    deliveryRecorded: designApproved && issued === tally?.total,
  }
}

export function isProjectDelivered(
  status: string,
  milestones: { mode: 'legacy' | 'unplanned' | 'agreed'; deliveryRecorded: boolean } | undefined,
) {
  return milestones?.deliveryRecorded === true || (milestones?.mode === 'legacy' && status === 'closed')
}

export function stageState(
  journey: ProjectJourney | undefined,
  designApproved: boolean,
  delivered: boolean,
) {
  const partial = Boolean(
    journey?.briefReady && journey.briefFullyAgreed === false,
  )
  const done = [
    Boolean(journey?.briefReady) && !partial,
    Boolean(journey?.designReady),
    designApproved,
    delivered,
  ]
  const current = !journey
    ? 0
    : !journey.briefReady
      ? 0
      : !journey.designReady
        ? 1
        : !designApproved
          ? 2
          : !delivered
            ? 3
            : -1
  return done.map(
    (complete, index) =>
      ({
        label: stageLabels[index],
        state: complete
          ? 'done'
          : index === 0 && partial
            ? 'partial'
            : index === current
              ? 'current'
              : 'upcoming',
      }) as const,
  )
}
export function uniqueProjectActions(actions: AttentionItem[]) {
  const ids = new Set<string>(),
    destinations = new Set<string>()
  return orderAttention(actions).filter((item) => {
    const to = item.to.replace(/\/$/, '')
    if (ids.has(item.id) || destinations.has(to)) return false
    ids.add(item.id)
    destinations.add(to)
    return true
  })
}
export function taskPresentation(item: AttentionItem) {
  const title = item.title.toLowerCase()
  switch (item.kind) {
    case 'brief':
      return title.includes('agree') && !title.includes('request')
        ? {
            title: 'Agree the brief',
            outcome:
              'Review the saved requirements and references, then record your decision.',
            button: 'Review brief',
          }
        : title.includes('review')
          ? {
              title: 'Review the brief',
              outcome:
                'Check requirements and references, then request client agreement.',
              button: 'Review brief',
            }
          : {
              title: 'Write the brief',
              outcome:
                'Capture requirements and references, then send the brief to the client to agree.',
              button: 'Open brief',
            }
    case 'proposal':
      return title.includes('accept')
        ? {
            title: 'Accept the proposal',
            outcome:
              'Review the exact proposal revision and its agreed scope, then record your decision.',
            button: 'Review proposal',
          }
        : title.includes('review')
          ? {
              title: 'Review the proposal',
              outcome:
                'Check the proposed scope and design direction before requesting client acceptance.',
              button: 'Review proposal',
            }
          : {
              title: 'Prepare the proposal',
              outcome:
                'Turn the agreed requirements into a proposal for internal review and client acceptance.',
              button: 'Open proposal',
            }
    case 'approval':
      return {
        title: 'Approve the design',
        outcome:
          'Review the shared design version and record the requested approval.',
        button: 'Review design',
      }
    case 'review':
      return {
        title: 'Review the design',
        outcome: 'Review the assigned design and leave your feedback.',
        button: 'Review design',
      }
    case 'internal_signoff':
      return title.includes('publish')
        ? {
            title: 'Publish the approved design',
            outcome:
              'Publish the internally approved version before sharing it for client review.',
            button: 'Open design',
          }
        : title.includes('feedback')
          ? {
              title: 'Address design feedback',
              outcome:
                'Update the working design using the internal review feedback.',
              button: 'Open design',
            }
          : {
              title: 'Review the design internally',
              outcome:
                'Check this exact version before it is shared for client approval.',
              button: 'Review design',
            }
    case 'submission':
      return {
        title: title.includes('awaiting')
          ? 'Review the submission'
          : title.includes('feedback')
            ? 'Address submission feedback'
            : 'Prepare the submission',
        outcome:
          'Prepare the requested work and send it to the project team for review.',
        button: 'Open submission',
      }
    default:
      return {
        title: item.title,
        outcome: 'Review the saved work and record the next decision.',
        button: 'Review',
      }
  }
}
export function nextMilestones(
  journey: ProjectJourney | undefined,
  designApproved: boolean,
) {
  return !journey?.briefReady
    ? ['Proposal acceptance', 'Design sign-off']
    : !journey.designReady
      ? ['Design sign-off', 'Delivery']
      : !designApproved
        ? ['Prepare delivery', 'Deliver the final package']
        : ['Release the final package', 'Complete the project']
}
export function projectActivitySentence(
  event: ProjectSummary['activity'][number],
) {
  const raw = event.subject?.trim()
  const enumSubjects = new Set([
    'project',
    'project_participant',
    'asset_version',
    'approval_request',
    'workspace_member',
    'stakeholder',
    'proposal_revision',
    'brief_revision',
  ])
  const recordId = /^(?:[a-z_]+:)?[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
  const subject =
    raw && !enumSubjects.has(raw) && raw !== event.eventType && !recordId.test(raw)
      ? raw
      : undefined
  const actor = event.actor?.trim() || 'LIGN',
    object = subject || 'the project'
  const phrases: Record<string, string> = {
    'project.created': `created ${object}`,
    'project.updated': `updated ${object}`,
    'project.archived': `archived ${object}`,
    'project.reopened': `reopened ${object}`,
    'project.participant.added':
      subject === actor
        ? 'joined the project'
        : `added ${subject || 'a participant'} to the project`,
    'project.participant.removed': `removed ${subject || 'a participant'} from the project`,
    'project.participant.role_changed': `updated project access for ${subject || 'a participant'}`,
    'brief.saved': 'updated the project brief',
    'brief.submitted': 'submitted the brief for review',
    'brief.agreement_requested': 'sent the brief for agreement',
    'brief.reviewed': 'reviewed the project brief',
    'brief.approver_responded': 'responded to the project brief',
    'brief.agreed': 'agreed the project brief',
    'brief.changes_requested': 'requested changes to the brief',
    'proposal.saved': 'updated the design proposal',
    'proposal.submitted': 'submitted the proposal for review',
    'proposal.acceptance_requested': 'sent the proposal for acceptance',
    'proposal.accepted': 'accepted the design proposal',
    'proposal.changes_requested': 'requested proposal changes',
    'design.feedback_addressed': 'recorded a fix for design feedback',
    'design.feedback_verified': 'verified a design correction',
    'design.feedback_reopened': 'reopened design feedback',
    'design.internal_review_requested': `submitted ${object} for internal review`,
    'design.internal_review_decided': `recorded an internal review of ${object}`,
    'asset.created': `created ${object}`,
    'version.created': `started a new version of ${object}`,
    'version.published': `published ${object}`,
    'review.created': `requested a review of ${object}`,
    'review.completed': `completed a review of ${object}`,
    'approval.sent': `requested approval for ${object}`,
    'approval.approved': `approved ${object}`,
    'approval.rejected': `requested changes to ${object}`,
    'release.released': `released ${object}`,
    'release.published': `released ${object}`,
    'release.withdrawn': `withdrew ${object}`,
    'comment.created': `commented on ${object}`,
    'annotation.created': `added a design note to ${object}`,
    'stakeholder.invited': `invited ${subject || 'a client'} to the project`,
  }
  return `${actor} ${phrases[event.eventType] ?? `updated ${object}`}`
}
export const projectStatusLabels: Record<string, string> = {
  draft: 'Draft',
  active: 'Active',
  on_hold: 'On hold',
  closed: 'Completed',
  archived: 'Archived',
}

export function taskTitle(item: AttentionItem) {
  const suffix = item.title.split(' · ').slice(1).join(' · ')
  return taskPresentation(item).title + (suffix ? ' · ' + suffix : '')
}
