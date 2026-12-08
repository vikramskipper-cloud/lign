import { describe, expect, it } from 'vitest'
import { needsAction, notificationGroup, notificationHref, notificationSentence, type DrawerNotification } from '../drawerModel'

function row(overrides: Partial<DrawerNotification> = {}): DrawerNotification {
  return {
    workspace_id: 'workspace', project_id: 'project',
    project_name: 'North Gate', object_name: 'Final Entrance',
    event_type: 'design.internal_review_requested', kind: 'reviews',
    versions: [1, 2], version_number: 2, version_id: 'latest',
    payload: { actor_display_name: 'North Gate Demo Designer', deep_link: { kind: 'version', id: 'latest' } },
    ...overrides,
  } as DrawerNotification
}

const sentence = (notification: DrawerNotification) => notificationSentence(notification)
  .map((part) => typeof part === 'string' ? part : `**${part.bold}**`).join('')

describe('notification drawer', () => {
  it('names the actor and lists bundled versions once', () => {
    expect(sentence(row())).toBe('**Demo Designer** submitted **V1, V2** of **Final Entrance** for your review')
    expect(notificationHref(row(), 'org')).toBe('/deep/version/latest')
  })

  it('formats system decisions and omits action styling after the decision', () => {
    expect(sentence(row({
      event_type: 'approval.approved', kind: 'approvals', versions: [3],
      payload: { actor_display_name: 'System' } as DrawerNotification['payload'],
    }))).toBe('Design **Final Entrance** **V3** was approved')
    expect(needsAction(row({ action_required: false }))).toBe(false)
  })

  it('routes a brief mention into its project', () => {
    expect(notificationHref(row({
      event_type: 'brief.mentioned', kind: 'mentions',
      payload: { actor_display_name: 'Demo Designer', deep_link: { kind: 'brief', id: 'note' } } as DrawerNotification['payload'],
    }), 'org')).toBe('/workspace/workspace/project/project/brief?org=org&step=open-questions')
  })

  it('groups by local day with a distinct yesterday', () => {
    const now = new Date(2026, 11, 11, 12)
    expect(notificationGroup(new Date(2026, 11, 11, 1).toISOString(), now)).toBe('Today')
    expect(notificationGroup(new Date(2026, 11, 10, 23).toISOString(), now)).toBe('Yesterday')
    expect(notificationGroup(new Date(2026, 11, 9, 10).toISOString(), now)).toBe('This week')
    expect(notificationGroup(new Date(2026, 11, 6, 10).toISOString(), now)).toBe('Earlier')
  })
})
