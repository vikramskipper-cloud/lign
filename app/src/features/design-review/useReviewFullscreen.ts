import { useEffect, useState, type RefObject } from 'react'
import { toast } from 'sonner'
export function useReviewFullscreen(ref: RefObject<HTMLDivElement | null>) {
  const [active, setActive] = useState(false)
  useEffect(() => {
    const change = () => setActive(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', change)
    return () => document.removeEventListener('fullscreenchange', change)
  }, [])
  const toggle = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else {
        const target =
          ref.current?.closest<HTMLElement>(
            '.review-compare-dialog,.design-review-workspace',
          ) ?? ref.current
        if (!target?.requestFullscreen) throw Error('Unavailable')
        await target.requestFullscreen()
      }
    } catch {
      toast.error('Full screen is unavailable in this browser.')
    }
  }
  return { active, toggle }
}
