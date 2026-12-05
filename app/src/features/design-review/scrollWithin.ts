/** Reveal a drawing or control without scrolling the project shell. */
export function scrollWithin(
  scroller: HTMLElement,
  target: HTMLElement,
  align: 'start' | 'nearest',
) {
  const viewport = scroller.getBoundingClientRect()
  const item = target.getBoundingClientRect()
  const top = viewport.top + scroller.clientTop
  const left = viewport.left + scroller.clientLeft
  const bottom = top + scroller.clientHeight
  const right = left + scroller.clientWidth
  const dy =
    align === 'start' || item.top < top
      ? item.top - top
      : Math.max(0, item.bottom - bottom)
  const dx =
    align === 'start'
      ? 0
      : item.left < left
        ? item.left - left
        : Math.max(0, item.right - right)
  if (dx || dy) scroller.scrollBy({ left: dx, top: dy, behavior: 'instant' })
}
