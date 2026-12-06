import { describe, expect, it } from 'vitest'
import { designPanelRoute, focusDesignFeedback } from './panelRoute'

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
