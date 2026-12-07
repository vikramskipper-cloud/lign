import { describe, it, expect } from 'vitest'
import {
  activeUpdateFilters,
  readUpdateFilters,
  matchesUpdate,
  updateDateRange,
  updateGroup,
  updateHref,
  updateSentence,
  updateTypeLabel,
} from '../inboxModel'
import type { Notification } from '../types'
const base = {
  id: 'n',
  workspace_id: 'w',
  project_id: 'p',
  event_type: 'approval.requested',
  notification_type: 'approval.awaiting_your_decision',
  category: 'governance_state_change',
  priority: 'high',
  subject_kind: 'approval_request',
  subject_label: 'Kitchen plan',
  payload: { actor_display_name: 'Maya Rao' },
} as Notification
const filters = () => readUpdateFilters(new URLSearchParams())
describe('updates-only inbox presentation', () => {
  it('uses factual sentences instead of action instructions and enum labels', () => {
    expect(updateSentence(base)).toBe(
      'Maya Rao requested approval for Kitchen plan',
    )
    expect(
      updateTypeLabel({
        ...base,
        event_type: 'annotation.resolved',
        category: 'project_activity',
      }),
    ).toBe('Design note')
    const n = {
      ...base,
      subject_label: 'governance_state_change',
      payload: { ...base.payload, subject_label: null },
    }
    expect(updateSentence(n)).toBe(
      'Maya Rao requested approval for an approval',
    )
    expect(
      updateSentence({ ...base, subject_label: 'lobby_elevation.pdf' }),
    ).toContain('lobby_elevation.pdf')
  })
  it('uses actor and object fallbacks without rendering notification codes', () => {
    expect(
      updateSentence({
        ...base,
        subject_label: null,
        payload: {
          ...base.payload,
          actor_display_name: '',
          subject_label: null,
        },
      }),
    ).toBe('LIGN requested approval for an approval')
  })
  it('keeps source/category alternatives as OR within each friendly type', () => {
    const f = { ...filters(), type: 'approvals' }
    expect(matchesUpdate({ ...base, event_type: 'change.accepted' }, f)).toBe(
      true,
    )
    expect(
      matchesUpdate(
        {
          ...base,
          event_type: 'release.published',
          category: 'project_activity',
        },
        f,
      ),
    ).toBe(true)
    expect(
      matchesUpdate(
        {
          ...base,
          event_type: 'annotation.resolved',
          category: 'project_activity',
        },
        f,
      ),
    ).toBe(false)
    expect(
      matchesUpdate(
        { ...base, event_type: 'project.updated', category: 'mentions' },
        { ...filters(), type: 'reviews' },
      ),
    ).toBe(true)
    expect(
      matchesUpdate(
        { ...base, event_type: 'project.participant.added' },
        { ...filters(), type: 'people' },
      ),
    ).toBe(true)
  })
  it('combines project and type filters rather than accepting a source in another project', () => {
    expect(
      matchesUpdate(base, {
        ...filters(),
        project: 'another',
        type: 'approvals',
      }),
    ).toBe(false)
  })
  it('counts filter families once, including a custom range as one filter', () => {
    expect(activeUpdateFilters({ ...filters(), date: 'custom' })).toBe(0)
    expect(
      activeUpdateFilters({
        ...filters(),
        project: 'p',
        type: 'approvals',
        date: 'custom',
        from: '2026-11-01',
        to: '2026-11-30',
        high: true,
        workspace: 'w',
      }),
    ).toBe(5)
  })
  it('uses calendar-day boundaries with an inclusive final day and priority values unchanged', () => {
    const f = { ...filters(), date: '7', high: true },
      now = new Date(2026, 11, 1, 15)
    const result = updateDateRange(f, now)
    expect(result.error).toBeNull()
    expect(result.filters.priority).toEqual(['critical', 'high'])
    expect(result.filters.dateFrom).toBe(new Date(2026, 10, 25).toISOString())
    expect(result.filters.dateTo).toContain('.999999Z')
  })
  it('rejects invalid or reversed custom dates before the RPC', () => {
    expect(
      updateDateRange(
        { ...filters(), date: 'custom', from: '2026-02-30' },
        new Date(),
      ).error,
    ).toBeTruthy()
    expect(
      updateDateRange(
        { ...filters(), date: 'custom', from: '2026-11-30', to: '2026-11-01' },
        new Date(),
      ).error,
    ).toBeTruthy()
  })
  it('groups using local calendar days and Monday week boundaries', () => {
    const now = new Date(2026, 11, 1, 15)
    expect(updateGroup(new Date(2026, 11, 1, 0, 1).toISOString(), now)).toBe(
      'Today',
    )
    expect(updateGroup(new Date(2026, 10, 30, 9).toISOString(), now)).toBe(
      'This week',
    )
    expect(updateGroup(new Date(2026, 10, 29, 23).toISOString(), now)).toBe(
      'Earlier',
    )
  })
  it('keeps item links internal and uses project or notification fallbacks', () => {
    expect(updateHref(base, 'o')).toBe('/workspace/w/project/p/overview')
    expect(
      updateHref(
        {
          ...base,
          payload: {
            ...base.payload,
            deep_link: {
              kind: 'approval',
              id: 'a',
              workspace_id: 'w',
              project_id: 'p',
            },
          },
        },
        'o',
      ),
    ).toBe('/deep/approval/a')
    expect(updateHref({ ...base, project_id: null }, 'o')).toBe(
      '/notifications?org=o&highlight=n',
    )
  })
  it('opens message mentions in the matching conversation', () => {
    expect(updateHref({
      ...base,
      payload: {
        ...base.payload,
        deep_link: { kind: 'chat_message', id: '42', workspace_id: 'w', project_id: 'p' },
      },
    }, 'o')).toBe('/messages?org=o&workspace=w&message=42&project=p')
  })
})
