import { describe, expect, it } from 'vitest'
import {
  designPanelRoute,
  feedbackRevisionParams,
  focusDesignFeedback,
} from './panelRoute'

describe('drawing panel links', () => {
  it('preserves earlier feedback and sends comment and redline links to this revision', () => {
    expect(designPanelRoute(new URLSearchParams('tab=feedback')).scope).toBe(
      'earlier',
    )
    expect(
      designPanelRoute(new URLSearchParams('tab=feedback&feedback=current'))
        .scope,
    ).toBe('current')
    expect(
      designPanelRoute(new URLSearchParams('tab=redlines&annotation=redline')),
    ).toMatchObject({
      section: 'feedback',
      scope: 'current',
    })
  })

  it('prioritizes linked feedback and falls back from invalid scope values', () => {
    for (const query of [
      'tab=feedback&feedback=earlier&annotation=mark',
      'tab=feedback&comment=thread',
      'tab=feedback&feedback=invalid',
    ]) {
      expect(designPanelRoute(new URLSearchParams(query)).scope).toBe('current')
    }
  })

  it('opens the design-wide thread and lets a drawing mark take over the panel', () => {
    const query = 'tab=feedback&feedback=design&designThread=question'
    expect(designPanelRoute(new URLSearchParams(query)).scope).toBe('design')
    expect(
      designPanelRoute(new URLSearchParams(query + '&annotation=mark')).scope,
    ).toBe('current')
    expect(focusDesignFeedback(new URLSearchParams(query)).toString()).toBe(
      'tab=feedback&feedback=current',
    )
  })

  it('drops revision-specific focus when navigating to a different revision', () => {
    const params = new URLSearchParams(
      'feedbackReturn=v2&annotation=mark&historyFilter=all&from=unfiled&discipline=design',
    )
    expect(feedbackRevisionParams(params, 'earlier').toString()).toBe(
      'tab=feedback&feedback=earlier&from=unfiled&discipline=design&historyFilter=all',
    )
    expect(feedbackRevisionParams(params, 'current').toString()).toBe(
      'tab=feedback&feedback=current&from=unfiled&discipline=design',
    )
  })

  it('keeps requirements, reviews, approvals and revision history reachable', () => {
    expect(
      designPanelRoute(
        new URLSearchParams('tab=requirements&requirement=check'),
      ).section,
    ).toBe('requirements')
    expect(designPanelRoute(new URLSearchParams('tab=reviews'))).toMatchObject({
      section: 'signoff',
      signoff: 'reviews',
    })
    expect(
      designPanelRoute(new URLSearchParams('approval=request')).section,
    ).toBe('signoff')
    expect(designPanelRoute(new URLSearchParams('tab=versions')).dialog).toBe(
      'versions',
    )
    expect(
      designPanelRoute(new URLSearchParams('tab=signoff&panel=files')),
    ).toMatchObject({ dialog: 'files', section: 'signoff' })
  })

  it('clears the previous panel scope when focusing a drawing mark', () => {
    const params = new URLSearchParams(
      'tab=requirements&panel=files&requirement=check&from=unfiled',
    )
    expect(focusDesignFeedback(params).toString()).toBe(
      'tab=feedback&from=unfiled&feedback=current',
    )
  })
})
