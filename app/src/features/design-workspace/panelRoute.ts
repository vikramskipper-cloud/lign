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
  return {
    section,
    scope:
      tab === 'feedback' && params.get('feedback') !== 'current'
        ? 'earlier'
        : 'current',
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
  next.delete('panel')
  next.delete('requirement')
  next.delete('signoff')
  return next
}
