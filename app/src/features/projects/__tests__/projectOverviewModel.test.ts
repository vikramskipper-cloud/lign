import { describe, it, expect } from 'vitest'
import {
  stageState,
  agreedScopeProgress,
  isProjectDelivered,
  uniqueProjectActions,
  projectActivitySentence,
  taskPresentation,
} from '../projectOverviewModel'
import type { AttentionItem } from '@/features/oversight/hub'
const item = (overrides: Partial<AttentionItem> = {}): AttentionItem => ({
  id: 'brief',
  kind: 'brief',
  title: 'Gather requirements and references',
  to: '/project/brief',
  responsible: 'Lead',
  canAct: true,
  audience: 'team',
  since: '2026-11-01T00:00:00Z',
  dueAt: null,
  ...overrides,
})
describe('Project header and Overview presentation', () => {
  it('does not mark partially agreed scope as a fully agreed brief', () => {
    const stages = stageState(
      { briefReady: true, briefFullyAgreed: false, designReady: false },
      false,
      false,
    )
    expect(stages[0].state).toBe('partial')
    expect(stages[1].state).toBe('current')
  })
  it('does not use completion status to invent earlier approvals', () => {
    const stages = stageState(
      { briefReady: false, designReady: false },
      false,
      true,
    )
    expect(stages.map((s) => s.state)).toEqual([
      'current',
      'upcoming',
      'upcoming',
      'done',
    ])
  })
  it('moves to delivery only after recorded design approvals', () => {
    const stages = stageState(
      { briefReady: true, briefFullyAgreed: true, designReady: true },
      true,
      false,
    )
    expect(stages.map((s) => s.state)).toEqual([
      'done',
      'done',
      'done',
      'current',
    ])
  })
  it('requires full sign-off and issue coverage for an agreed scope', () => {
    expect(agreedScopeProgress({ total: 5, signedOff: 5 }, 2)).toEqual({
      designApproved: true,
      deliveryRecorded: false,
    })
    expect(agreedScopeProgress({ total: 5, signedOff: 5 }, 5).deliveryRecorded).toBe(true)
    expect(agreedScopeProgress({ total: 5, signedOff: 4 }, 5).deliveryRecorded).toBe(false)
    expect(agreedScopeProgress({ total: 0, signedOff: 0 }, 0).deliveryRecorded).toBe(false)
    expect(agreedScopeProgress({ total: 1, signedOff: 1 }, null).deliveryRecorded).toBe(false)
  })
  it('keeps closure as a legacy delivery signal only', () => {
    expect(isProjectDelivered('closed', { mode: 'legacy', deliveryRecorded: false })).toBe(true)
    expect(isProjectDelivered('closed', { mode: 'agreed', deliveryRecorded: false })).toBe(false)
    expect(isProjectDelivered('closed', { mode: 'unplanned', deliveryRecorded: false })).toBe(false)
    expect(isProjectDelivered('closed', undefined)).toBe(false)
    expect(isProjectDelivered('active', { mode: 'agreed', deliveryRecorded: true })).toBe(true)
  })
  it('shows a task once across hero and remaining rows, retaining the actionable copy', () => {
    const rows = uniqueProjectActions([
      item({ canAct: false }),
      item({ id: 'duplicate', canAct: true }),
      item({ id: 'design', kind: 'approval', to: '/approval/1' }),
    ])
    expect(rows.map((r) => r.id)).toEqual(['design', 'duplicate'])
  })
  it('keeps different versions and decision requests distinct', () => {
    expect(
      uniqueProjectActions([
        item({ id: 'a', to: '/asset/a/v/1' }),
        item({ id: 'b', to: '/asset/a/v/2' }),
      ]),
    ).toHaveLength(2)
  })
  it('writes activity as sentences and never prints raw event enums', () => {
    expect(
      projectActivitySentence({
        id: '1',
        eventType: 'project.participant.added',
        actor: 'Demo User',
        subject: 'Demo User',
        at: '',
      }),
    ).toBe('Demo User joined the project')
    expect(
      projectActivitySentence({
        id: '2',
        eventType: 'unknown.raw_enum',
        actor: 'Demo User',
        subject: null,
        at: '',
      }),
    ).toBe('Demo User updated the project')
  })
  it('preserves filenames while hiding enum subjects in activity', () => {
    expect(
      projectActivitySentence({
        id: 'a',
        eventType: 'version.published',
        actor: 'Alex',
        subject: 'timber_detail.pdf',
        at: '',
      }),
    ).toBe('Alex published timber_detail.pdf')
    expect(
      projectActivitySentence({
        id: 'b',
        eventType: 'unknown.event',
        actor: 'Alex',
        subject: 'project_participant',
        at: '',
      }),
    ).toBe('Alex updated the project')
  })
  it('uses a specific next-step verb without changing action permissions', () => {
    const source = item()
    expect(taskPresentation(source).title).toBe('Write the brief')
    expect(source.canAct).toBe(true)
  })
})
