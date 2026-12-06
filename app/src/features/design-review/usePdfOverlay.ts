import { useEffect, useState } from 'react'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'

interface OverlayRequest {
  earlier: PDFDocumentProxy | null
  later: PDFDocumentProxy | null
  earlierPage: number
  laterPage: number
  enabled: boolean
}
interface OverlayResult extends Omit<OverlayRequest, 'enabled'> {
  page: PDFPageProxy | null
  error?: string
}

export function usePdfOverlay({
  earlier,
  later,
  earlierPage,
  laterPage,
  enabled,
}: OverlayRequest) {
  const [result, setResult] = useState<OverlayResult | null>(null)
  useEffect(() => {
    if (!enabled || !earlier || !later) return
    let active = true
    const request = { earlier, later, earlierPage, laterPage }
    void Promise.all([earlier.getPage(earlierPage), later.getPage(laterPage)])
      .then(([first, second]) => {
        if (!active) return
        const left = first.getViewport({ scale: 1 })
        const right = second.getViewport({ scale: 1 })
        const fits =
          Math.abs(left.width - right.width) < 0.5 &&
          Math.abs(left.height - right.height) < 0.5
        setResult(
          fits
            ? { ...request, page: second }
            : {
                ...request,
                page: null,
                error:
                  'Overlay requires sheets with the same size and orientation.',
              },
        )
      })
      .catch(() => {
        if (active)
          setResult({
            ...request,
            page: null,
            error: 'Could not load the overlay.',
          })
      })
    return () => {
      active = false
    }
  }, [enabled, earlier, later, earlierPage, laterPage])
  return enabled &&
    earlier &&
    later &&
    result?.earlier === earlier &&
    result.later === later &&
    result.earlierPage === earlierPage &&
    result.laterPage === laterPage
    ? result
    : null
}
