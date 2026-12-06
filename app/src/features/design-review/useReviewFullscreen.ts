import { useEffect, useState, type RefObject } from 'react'
import { toast } from 'sonner'

export function useReviewFullscreen(
  ref: RefObject<HTMLDivElement | null>,
  allowExpanded = false,
) {
  const [active, setActive] = useState(false)
  const [expanded, setExpanded] = useState<HTMLElement | null>(null)

  useEffect(() => {
    const change = () => setActive(Boolean(document.fullscreenElement))
    change()
    document.addEventListener('fullscreenchange', change)
    return () => document.removeEventListener('fullscreenchange', change)
  }, [])

  useEffect(() => {
    if (!expanded) return
    expanded.dataset.reviewExpanded = 'true'
    function escape(event: KeyboardEvent) {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !document.querySelector('[role="dialog"], [role="menu"]')
      ) {
        setExpanded(null)
      }
    }
    window.addEventListener('keydown', escape)
    return () => {
      delete expanded.dataset.reviewExpanded
      window.removeEventListener('keydown', escape)
    }
  }, [expanded])

  const toggle = async () => {
    if (expanded) {
      setExpanded(null)
      return
    }
    const target =
      ref.current?.closest<HTMLElement>(
        '.review-compare-dialog,.design-review-workspace',
      ) ?? ref.current
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else {
        if (!target?.requestFullscreen) throw Error('Unavailable')
        await target.requestFullscreen()
      }
    } catch {
      if (allowExpanded && target && !document.fullscreenElement)
        setExpanded(target)
      else toast.error('Full screen is unavailable in this browser.')
    }
  }
  return { active: active || Boolean(expanded), toggle }
}
