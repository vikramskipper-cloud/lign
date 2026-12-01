import { describe, it, expect } from 'vitest'
import { greeting, homeQueues, homeSummary } from '../homeModel'
import type { AttentionItem, OverviewHub } from '../hub'
const action = (
  id: string,
  canAct: boolean,
  kind: AttentionItem['kind'] = 'brief',
): AttentionItem => ({
  id,
  canAct,
  kind,
  title: id,
  to: '/item',
  responsible: 'Assigned person',
  audience: kind === 'review' ? 'reviewers' : 'team',
  since: '2026-11-01T00:00:00Z',
  dueAt: null,
})
function hub(actions: AttentionItem[], lead = 'Alex'): OverviewHub {
  return {
    organizationId: 'o',
    organizationName: 'Studio',
    workspaces: [],
    library: [],
    projects: [
      {
        id: 'p',
        name: 'House',
        code: null,
        status: 'active',
        workspaceId: 'w',
        workspaceName: 'Team',
        summary: {
          projectId: 'p',
          workspaceId: 'w',
          internal: true,
          lead,
          phase: 'Design proposal',
          briefReady: true,
          designReady: false,
          actions,
          shared: [],
          activity: [],
          accepted: {
            brief: true,
            proposal: false,
            briefRevision: null,
            proposalRevision: null,
          },
        },
      },
    ],
  }
}
describe('organisation home queues', () => {
  it('keeps work assigned to others out of missing team', () => {
    const data = hub([
      action('a', true),
      action('b', false),
      action('review-r', false, 'review'),
    ])
    const q = homeQueues(data, ['r'], true)
    expect(q.mine.map((x) => x.id)).toEqual(['a'])
    expect(q.waiting.map((x) => x.id)).toEqual(['b', 'review-r'])
    expect(q.missing).toEqual([])
  })
  it('isolates unassigned reviews and missing leads without double counting', () => {
    const q = homeQueues(
      hub([action('review-r', false, 'review')], 'Not assigned'),
      [],
      true,
    )
    expect(q.waiting).toEqual([])
    expect(q.missing.map((x) => x.id)).toEqual(['lead-p', 'review-r'])
    expect(q.missing[0].to).toBe('/workspace/w/project/p/people')
  })
  it('never infers absent reviewers from an unfinished or failed read', () => {
    expect(
      homeQueues(hub([action('review-r', false, 'review')]), [], false).missing,
    ).toEqual([])
  })
  it('includes library decisions in personal work', () => {
    const data = hub([])
    data.library = [action('library', true, 'library')]
    expect(homeQueues(data, [], true).mine[0].projectName).toBe(
      'Organisation library',
    )
  })
  it('uses singular and zero-count copy', () => {
    expect(homeSummary(1, 2)).toBe('1 decision needs you. 2 waiting on others.')
    expect(homeSummary(0, 0)).toBe(
      "You're all caught up. Nothing is waiting on anyone else.",
    )
  })
  it('chooses the greeting at local time boundaries', () => {
    expect([0, 11, 12, 17, 18, 23].map(greeting)).toEqual([
      'Good morning',
      'Good morning',
      'Good afternoon',
      'Good afternoon',
      'Good evening',
      'Good evening',
    ])
  })
})
