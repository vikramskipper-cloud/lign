import { useEffect, useRef } from 'react'
import { getDocument, GlobalWorkerOptions, type RenderTask } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

export default function PdfCardThumbnail({ src }: { src: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const task = getDocument({
      url: src, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true,
      standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/', enableXfa: false,
    })
    let disposed = false
    let render: RenderTask | undefined
    void task.promise.then((pdf) => pdf.getPage(1)).then((page) => {
      if (disposed) return
      const original = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: Math.min(112 / original.width, 80 / original.height) })
      element.width = Math.ceil(viewport.width)
      element.height = Math.ceil(viewport.height)
      render = page.render({ canvas: element, viewport })
      return render.promise
    }).catch(() => {})
    return () => {
      disposed = true
      render?.cancel()
      void task.destroy().catch(() => {})
    }
  }, [src])
  return <canvas ref={canvas} aria-hidden="true" />
}
