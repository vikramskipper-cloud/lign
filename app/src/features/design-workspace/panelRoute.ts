export type DesignFeedbackScope = 'current' | 'earlier' | 'design'

export type DesignUtility = 'details' | 'files' | 'versions'

function utility(value: string | null): DesignUtility | null {
  return value === 'details' || value === 'files' || value === 'versions'
    ? value
    : null
}

export function designPanelRoute(params: URLSearchParams) {
  const tab = params.get('tab')
  const dialog = utility(params.get('panel')) ?? utility(tab)
  const section =
    tab === 'requirements' || params.has('requirement')
      ? 'requirements'
      : tab === 'signoff' ||
          tab === 'approvals' ||
          tab === 'reviews' ||
          (!tab && (params.has('approval') || params.has('review')))
        ? 'signoff'
        : 'feedback'
  const feedback = params.get('feedback')
  let scope: DesignFeedbackScope = 'current'
  if (
    tab === 'feedback' &&
    !params.has('annotation') &&
    !params.has('comment')
  ) {
    if (feedback === 'design') scope = 'design'
    else if (!feedback || feedback === 'earlier') scope = 'earlier'
  }
  return {
    section,
    scope,
    signoff:
      params.get('signoff') ??
      (tab === 'reviews' || params.has('review') ? 'reviews' : null),
    dialog,
  }
}

export function focusDesignFeedback(params: URLSearchParams) {
  const next = new URLSearchParams(params)
  next.set('tab', 'feedback')
  next.set('feedback', 'current')
  next.delete('designThread')
  next.delete('panel')
  next.delete('requirement')
  next.delete('signoff')
  return next
}

export function feedbackRevisionParams(
  params: URLSearchParams,
  scope: 'current' | 'earlier',
) {
  const next = new URLSearchParams({ tab: 'feedback', feedback: scope })
  for (const key of ['from', 'discipline']) {
    const value = params.get(key)
    if (value) next.set(key, value)
  }
  if (scope === 'earlier' && params.get('historyFilter') === 'all')
    next.set('historyFilter', 'all')
  return next
}
