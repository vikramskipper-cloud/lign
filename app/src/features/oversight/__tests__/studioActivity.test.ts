import { describe, expect, it } from 'vitest'
import { profileInitials } from '@/lib/profileInitials'
import { groupStudioActivity, type StudioEvent } from '../studioActivity'

function event(overrides: Partial<StudioEvent> = {}): StudioEvent {
  return {
    id: 'event-1',
    projectId: 'north-gate',
    project: 'North Gate',
    workspace: 'Architecture',
    eventType: 'project.updated',
    subject: 'Final Entrance',
    actor: 'Demo User',
    at: '2026-12-07T10:00:00Z',
    shared: [],
    ...overrides,
  }
}

describe('studio activity', () => {
  it('uses the same initials for a profile name and email fallback', () => {
    expect(profileInitials('Demo User')).toBe('DE')
    expect(profileInitials('demo@example.invalid')).toBe('DE')
  })

  it('groups only consecutive identical events in the same project within 24 hours', () => {
    const result = groupStudioActivity([
      event(),
      event({ id: 'event-2', at: '2026-12-07T09:00:00Z' }),
      event({ id: 'event-3', projectId: 'another-north-gate', at: '2026-12-07T08:00:00Z' }),
      event({ id: 'event-4', at: '2026-12-07T07:00:00Z' }),
      event({ id: 'event-5', at: '2026-12-06T07:00:00Z' }),
    ])
    expect(result.map((group) => group.count)).toEqual([2, 1, 1, 1])
  })

  it('names the design version and resolves sign-off to a uniquely matching drawing', () => {
    const shared = [{
      id: 'design-v3', name: 'Arrival and welcome desk', revision: 3,
      to: '/design', at: '', recipients: null, decisionStatus: 'approved',
    }]
    expect(groupStudioActivity([event({ subject: shared[0].name, shared })])[0].detail)
      .toEqual({ action: 'updated design ', object: 'Arrival and welcome desk' })
    const signOff = event({
      eventType: 'approval.sent',
      subject: 'North Gate V3 design sign-off',
      shared,
    })
    expect(groupStudioActivity([event({ subject: 'v3' })])[0].detail)
      .toEqual({ action: 'updated design ', object: 'v3' })
    expect(groupStudioActivity([signOff])[0].detail)
      .toEqual({ action: 'requested sign-off on design ', object: 'Arrival and welcome desk', suffix: ' V3' })
    expect(groupStudioActivity([{
      ...signOff, shared: [...shared, { ...shared[0], id: 'another-v3', name: 'Another drawing' }],
    }])[0].detail).toEqual({ action: 'requested sign-off on design ', object: 'V3' })
  })
  it.each([
    ['project.created', 'North Gate', 'created project ', 'North Gate'],
    ['asset.updated', 'Final Entrance', 'updated design ', 'Final Entrance'],
    ['brief.saved', null, 'updated brief for project ', 'North Gate'],
    ['proposal.accepted', 'Fit-out proposal', 'accepted proposal ', 'Fit-out proposal'],
    ['release.released', 'Final package', 'issued release ', 'Final package'],
    ['comment.created', 'Welcome counter', 'commented on design ', 'Welcome counter'],
    ['stakeholder.invited', 'Alex Reid', 'invited stakeholder ', 'Alex Reid'],
  ])('formats %s with an object type and a name', (eventType, subject, action, object) => {
    expect(groupStudioActivity([event({ eventType, subject })])[0].detail).toEqual({ action, object })
  })

})
