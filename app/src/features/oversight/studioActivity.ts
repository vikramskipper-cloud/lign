import type { ProjectSummary } from './hub'
import { projectActivitySentence } from '@/features/projects/projectOverviewModel'

export type StudioEvent = ProjectSummary['activity'][number] & {
  projectId: string
  project: string
  workspace: string | null
  shared: ProjectSummary['shared']
}

function describe(event: StudioEvent) {
  const subject = event.subject?.trim() ?? ''
  const isApproval = event.eventType === 'approval.sent' || event.eventType === 'approval.requested'
  if (isApproval) {
    const revision = subject.match(/\bV(\d+)\b/i)?.[1]
    if (revision) {
      const designs = event.shared.filter((version) => version.revision === Number(revision))
      return designs.length === 1
        ? { action: 'requested sign-off on ', object: designs[0].name, suffix: ' V' + revision }
        : { action: 'requested sign-off on design ', object: 'V' + revision }
    }
    const object = subject.replace(/(?:^|\s+)(?:design\s+)?(?:sign[- ]off|approval)$/i, '').trim()
    return object && object !== event.project
      ? { action: 'requested sign-off on ', object }
      : { action: 'requested design sign-off' }
  }
  if (/^v\d+$/i.test(subject) && (
    /^(version|design|asset)\./.test(event.eventType) ||
    (event.eventType === 'project.updated' && subject !== event.project)
  )) {
    const verb = event.eventType === 'version.published' ? 'published'
      : event.eventType === 'version.created' ? 'started'
      : 'updated'
    return { action: verb + ' design ', object: subject }
  }
  const actor = event.actor?.trim() || 'LIGN'
  return { action: projectActivitySentence(event).slice(actor.length).trimStart() }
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
