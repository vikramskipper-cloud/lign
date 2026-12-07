import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ReviewToolbar,
  type Zoom,
} from '@/features/design-review/ReviewToolbar'
import { MarkupLayer } from '@/features/design-review/MarkupLayer'
import { DEFAULT_MARK_COLOR, type ReviewContext } from '@/features/design-review/model'
import { useReviewFullscreen } from '@/features/design-review/useReviewFullscreen'
import '@/features/design-review/review.css'
export function ImageViewer({
  src,
  alt,
  overlay,
  review,
  onRetry,
}: {
  src: string
  alt?: string
  overlay?: ReactNode
  review?: ReviewContext
  onRetry?: () => Promise<string | undefined>
}) {
  const root = useRef<HTMLDivElement>(null),
    scroll = useRef<HTMLDivElement>(null),
    [natural, setNatural] = useState<{ width: number; height: number } | null>(
      null,
    ),
    [size, setSize] = useState({ width: 800, height: 700 }),
    [zoom, setZoom] = useState<Zoom>('page'),
    [rotation, setRotation] = useState(0),
    [color, setColor] = useState(DEFAULT_MARK_COLOR),
    [strokeWidth, setStrokeWidth] = useState(2),
    [failed, setFailed] = useState(false)
  const [displaySrc, setDisplaySrc] = useState(src),
    [reload, setReload] = useState(0)
  const retry = async () => {
    const fresh = await onRetry?.()
    setDisplaySrc(fresh ?? src)
    setReload((n) => n + 1)
  }
  const fullscreen = useReviewFullscreen(root)
  useEffect(() => {
    setNatural(null)
    setFailed(false)
    const image = new Image()
    image.onload = () =>
      setNatural({ width: image.naturalWidth, height: image.naturalHeight })
    image.onerror = () => setFailed(true)
    image.src = displaySrc
    return () => {
      image.onload = null
      image.onerror = null
    }
  }, [displaySrc, reload])
  useEffect(() => {
    if (!scroll.current) return
    const observer = new ResizeObserver(([e]) =>
      setSize({ width: e.contentRect.width, height: e.contentRect.height }),
    )
    observer.observe(scroll.current)
    return () => observer.disconnect()
  }, [])
  const rotated = rotation % 180 !== 0,
    w = natural ? (rotated ? natural.height : natural.width) : 1,
    h = natural ? (rotated ? natural.width : natural.height) : 1,
    scale =
      typeof zoom === 'number'
        ? zoom
        : zoom === 'page'
          ? Math.min((size.width - 48) / w, (size.height - 48) / h)
          : (size.width - 48) / w,
    width = Math.max(1, w * scale),
    height = Math.max(1, h * scale)
  return (
    <div
      ref={root}
      className="review-viewer"
      aria-label={`Image preview: ${alt ?? 'Drawing'}`}
    >
      <ReviewToolbar
        review={review}
        zoom={zoom}
        setZoom={setZoom}
        rotate={() => setRotation((r) => (r + 90) % 360)}
        color={color}
        setColor={setColor}
        strokeWidth={strokeWidth}
        setStrokeWidth={setStrokeWidth}
        src={src}
        title={alt ?? 'Drawing'}
        fullscreen={() => void fullscreen.toggle()}
        fullscreenActive={fullscreen.active}
      />
      <div
        ref={scroll}
        className="review-scroll"
        data-review-scroll="pages"
        tabIndex={0}
        aria-label="Scrollable image"
      >
        {failed ? (
          <p className="review-error" role="alert">
            This image could not be opened. Download the original to view it.
            <button onClick={() => void retry()}>Retry preview</button>
          </p>
        ) : !natural ? (
          <p className="review-error" role="status">
            Opening image…
          </p>
        ) : (
          <div
            className="review-pages"
            style={{ minHeight: '100%', justifyContent: 'center' }}
          >
            <div className="review-page" style={{ width, height }}>
              <img
                src={displaySrc}
                alt={alt ?? ''}
                draggable={false}
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  width: natural.width * scale,
                  height: natural.height * scale,
                  maxWidth: 'none',
                  transform: `translate(-50%,-50%) rotate(${rotation}deg)`,
                }}
              />
              {review ? (
                <MarkupLayer
                  review={review}
                  rotation={rotation}
                  color={color}
                  strokeWidth={strokeWidth}
                />
              ) : (
                overlay
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
