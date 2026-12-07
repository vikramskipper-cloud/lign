import { DEFAULT_MARK_COLOR } from '@/features/design-review/model'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu'
import { RegisterDocumentReload } from '@/features/design-review/documentControls'
import {
  useEffect,
  useRef,
  useState,
  useCallback,
  useId,
  useContext,
} from 'react'
import {
  getDocument,
  GlobalWorkerOptions,
  TextLayer,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { useSearchParams } from 'react-router'
import { ChevronLeft, ChevronRight, ChevronDown, MapPin } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogBody,
  DialogHeader,
} from '@/ui/dialog'
import { humanizeError } from '@/features/shared/errors'
import { scrollWithin } from '@/features/design-review/scrollWithin'
import type { PdfComparison } from '@/features/design-review/pdfComparison'
import {
  sheetLabel,
  type SheetLabels,
} from '@/features/design-review/sheetMatching'
import { PdfSearch } from '@/features/design-review/PdfSearch'
import { MarkupLayer } from '@/features/design-review/MarkupLayer'
import {
  ReviewToolbar,
  type Zoom,
} from '@/features/design-review/ReviewToolbar'
import {
  isRenderablePosition,
  isOpenDrawingMark,
  type ReviewContext,
} from '@/features/design-review/model'
import {
  useCommentsForVersion,
  type CommentRow,
} from '@/features/comments/queries'
import { useAnnotationsForVersion } from '@/features/annotations/queries'
import { useReviewFullscreen } from '@/features/design-review/useReviewFullscreen'
import { usePdfGestures, usePdfZoom } from '@/features/design-review/usePdfZoom'
import '@/features/design-review/review.css'
GlobalWorkerOptions.workerSrc = workerUrl
export function PdfViewer({
  src,
  title,
  review,
  comparison,
  onRetry,
}: {
  src: string
  title: string
  review?: ReviewContext
  comparison?: PdfComparison
  onRetry?: () => Promise<string | undefined>
}) {
  const initialPage = comparison?.initialPage ?? 1
  const root = useRef<HTMLDivElement>(null),
    scroll = useRef<HTMLDivElement>(null),
    [pdf, setPdf] = useState<PDFDocumentProxy | null>(null),
    [error, setError] = useState(''),
    [exportingMarkup, setExportingMarkup] = useState(false),
    [exportOpen, setExportOpen] = useState(false),
    [searchOpen, setSearchOpen] = useState(false),
    [includeInternal, setIncludeInternal] = useState(false),
    [keepSize, setKeepSize] = useState(false),
    [independentZoom, setIndependentZoom] = useState<Zoom>('fit'),
    [labels, setLabels] = useState<SheetLabels | null>(null),
    [rotation, setRotation] = useState(0),
    [size, setSize] = useState({ width: 800, height: 700 }),
    [current, setCurrent] = useState(initialPage),
    [pageInput, setPageInput] = useState(String(initialPage)),
    [thumbnails, setThumbnails] = useState(true),
    [color, setColor] = useState(DEFAULT_MARK_COLOR),
    [strokeWidth, setStrokeWidth] = useState(2),
    [first, setFirst] = useState({ width: 595, height: 842 }),
    [password, setPassword] = useState<{
      submit: (value: string) => void
      wrong: boolean
    } | null>(null),
    [passwordText, setPasswordText] = useState(''),
    [params] = useSearchParams(),
    annotations = useAnnotationsForVersion(review?.versionId)
  const comments = useCommentsForVersion(
    !comparison ? review?.versionId : undefined,
    annotations.data?.map((mark) => mark.id) ?? [],
  )
  const id = useId()
  const zoom = comparison?.zoom ?? independentZoom
  const setZoom = comparison?.onZoomChange ?? setIndependentZoom
  const comparing = Boolean(comparison)
  const requestedPage = comparison?.requestedPage
  const onPageChange = comparison?.onPageChange
  const onSheetsChange = comparison?.onSheetsChange
  const onDocumentChange = comparison?.onDocumentChange
  const [documentSrc, setDocumentSrc] = useState(src),
    [reload, setReload] = useState(0)
  const retry = async () => {
    const fresh = await onRetry?.()
    setDocumentSrc(fresh ?? src)
    setReload((n) => n + 1)
  }
  const registerReload = useContext(RegisterDocumentReload)
  const reloadRef = useRef(retry)
  reloadRef.current = retry
  useEffect(() => {
    if (!registerReload || comparing || !pdf) return
    registerReload(() => void reloadRef.current())
    return () => registerReload(null)
  }, [comparing, pdf, registerReload])
  const fullscreen = useReviewFullscreen(root, !comparing),
    lastPage = useRef(initialPage),
    lastFocused = useRef('')
  const {
    select: selectZoom,
    apply: applyZoom,
    applied: zoomAnchored,
  } = usePdfZoom(scroll, zoom, setZoom)
  const gestureEnabled = Boolean(
    pdf && fullscreen.active && !password && !error,
  )
  usePdfGestures(scroll, gestureEnabled, Boolean(review?.mode), applyZoom)
  lastPage.current = current
  useEffect(() => {
    let alive = true
    setError('')
    setPdf(null)
    setPassword(null)
    const task = getDocument({
      url: documentSrc,
      cMapUrl: '/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      wasmUrl: '/pdfjs/wasm/',
      enableXfa: false,
    })
    task.onPassword = (submit: (value: string) => void, reason: number) => {
      if (alive) {
        setPassword({ submit, wrong: reason === 2 })
        setPasswordText('')
      }
    }
    void task.promise
      .then(async (doc) => {
        const page = await doc.getPage(1),
          view = page.getViewport({ scale: 1 })
        if (alive) {
          setFirst({ width: view.width, height: view.height })
          setPdf(doc)
          setPassword(null)
        }
      })
      .catch(() => {
        if (alive)
          setError(
            'This PDF could not be opened. Check that the file is a valid PDF, or try downloading the original.',
          )
      })
    return () => {
      alive = false
      void task.destroy()
    }
  }, [documentSrc, reload])
  useEffect(() => {
    let alive = true
    setLabels(null)
    if (pdf) {
      void pdf
        .getPageLabels()
        .catch(() => null)
        .then((loaded) => {
          if (alive)
            setLabels(
              loaded ?? Array.from({ length: pdf.numPages }, () => null),
            )
        })
    }
    return () => {
      alive = false
    }
  }, [pdf])
  useEffect(() => {
    onDocumentChange?.(pdf)
    return () => onDocumentChange?.(null)
  }, [onDocumentChange, pdf])
  useEffect(() => {
    onSheetsChange?.(labels)
  }, [onSheetsChange, labels])
  useEffect(() => {
    onPageChange?.(current)
  }, [onPageChange, current])
  useEffect(() => {
    if (!scroll.current) return
    const observer = new ResizeObserver(([e]) =>
      setSize({ width: e.contentRect.width, height: e.contentRect.height }),
    )
    observer.observe(scroll.current)
    return () => observer.disconnect()
  }, [pdf, thumbnails])
  const jump = useCallback(
    (page: number) => {
      if (!pdf) return
      const n = Math.max(1, Math.min(pdf.numPages, page))
      const container = scroll.current
      const target = container?.querySelector<HTMLElement>(
        `[data-pdf-page="${n}"]`,
      )
      if (container && target) scrollWithin(container, target, 'start')
      setCurrent(n)
      setPageInput(String(n))
    },
    [pdf],
  )
  useEffect(() => {
    if (pdf) jump(lastPage.current)
  }, [pdf, jump])
  useEffect(() => {
    if (comparing && !zoomAnchored.current)
      jump(requestedPage ?? lastPage.current)
    zoomAnchored.current = false
  }, [comparing, requestedPage, zoom, jump, zoomAnchored])

  useEffect(() => {
    const id =
        review?.interactive === false
          ? review.focusedAnnotationId
          : params.get('annotation'),
      a = annotations.data?.find(
        (a) => a.id === id && a.version_file_id === review?.versionFileId,
      )
    if (a?.page_number && pdf && lastFocused.current !== id) {
      jump(a.page_number)
      lastFocused.current = id ?? ''
    }
  }, [params, annotations.data, review, pdf, jump])
  useEffect(() => {
    const focus = (e: Event) => {
      const id = (e as CustomEvent<string>).detail,
        a = annotations.data?.find(
          (a) => a.id === id && a.version_file_id === review?.versionFileId,
        )
      if (a?.page_number) jump(a.page_number)
    }
    window.addEventListener('lign:focus-design-mark', focus)
    return () => window.removeEventListener('lign:focus-design-mark', focus)
  }, [annotations.data, review?.versionFileId, jump])
  useEffect(() => {
    if (!pdf || !scroll.current) return
    const container = scroll.current,
      visible = new Set<HTMLElement>()
    let frame = 0
    const update = () => {
      const top = container.getBoundingClientRect().top
      let best = 1,
        distance = Infinity
      for (const el of visible) {
        const rect = el.getBoundingClientRect(),
          d = rect.bottom <= top ? Infinity : Math.abs(rect.top - top)
        if (d < distance) {
          best = Number(el.dataset.pdfPage)
          distance = d
        }
      }
      if (visible.size) {
        setCurrent(best)
        setPageInput(String(best))
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          e.isIntersecting
            ? visible.add(e.target as HTMLElement)
            : visible.delete(e.target as HTMLElement)
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(update)
      },
      { root: container, threshold: [0, 0.05, 0.25, 0.5, 0.75, 1] },
    )
    container
      .querySelectorAll<HTMLElement>('[data-pdf-page]')
      .forEach((el) => observer.observe(el))
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [pdf, rotation, zoom])
  const exportableMarks =
    (review &&
      pdf &&
      annotations.data?.filter(
        (mark) =>
          mark.version_file_id === review.versionFileId &&
          mark.status !== 'archived' &&
          mark.page_number &&
          mark.page_number >= 1 &&
          mark.page_number <= pdf.numPages &&
          ['page_point', 'page_region'].includes(mark.anchor_kind) &&
          isRenderablePosition(
            mark.position,
            mark.anchor_kind === 'page_region',
          ),
      )) ||
    []
  const hasSharedMarkup = exportableMarks.some(
    (mark) => mark.audience === 'shared',
  )
  const openSheets = new Map<number, number>()
  if (!comparison && comments.isSuccess) {
    const threads = new Map<string, CommentRow[]>()
    for (const comment of comments.data) {
      if (
        !comment.target_annotation_id ||
        comment.parent_comment_id ||
        comment.deleted_at
      )
        continue
      const group = threads.get(comment.target_annotation_id) ?? []
      group.push(comment)
      threads.set(comment.target_annotation_id, group)
    }
    for (const mark of exportableMarks) {
      if (
        mark.page_number &&
        isOpenDrawingMark(mark, threads.get(mark.id) ?? [])
      ) {
        openSheets.set(
          mark.page_number,
          (openSheets.get(mark.page_number) ?? 0) + 1,
        )
      }
    }
  }
  const downloadMarkup = async () => {
    if (!pdf || !review || exportingMarkup) return
    setExportOpen(false)
    setExportingMarkup(true)
    try {
      const { exportReviewPdf } =
        await import('@/features/design-review/pdfExport')
      const bytes = await exportReviewPdf(pdf, review, {
        includeInternal,
        keepSize,
      })
      const url = URL.createObjectURL(
        new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }),
      )
      const link = document.createElement('a')
      link.href = url
      link.download =
        title.replace(/\.pdf$/i, '') +
        (includeInternal
          ? ' - internal review notes'
          : ' - shared review notes') +
        (keepSize ? ' - original size.pdf' : '.pdf')
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (error) {
      toast.error('Could not download the marked-up PDF', {
        description: humanizeError(error),
      })
    } finally {
      setExportingMarkup(false)
    }
  }
  return (
    <div
      ref={root}
      className="review-viewer"
      aria-label={`PDF preview: ${title}`}
    >
      <ReviewToolbar
        review={review}
        zoom={zoom}
        setZoom={selectZoom}
        rotate={() => setRotation((r) => (r + 90) % 360)}
        color={color}
        setColor={setColor}
        strokeWidth={strokeWidth}
        setStrokeWidth={setStrokeWidth}
        src={src}
        title={title}
        fullscreen={() => void fullscreen.toggle()}
        fullscreenActive={fullscreen.active}
        thumbnails={thumbnails}
        toggleThumbnails={() => setThumbnails((v) => !v)}
        searchOpen={searchOpen}
        toggleSearch={pdf ? () => setSearchOpen((open) => !open) : undefined}
        navigation={
          pdf ? (
            <>
              <form
                className="review-pager"
                onSubmit={(e) => {
                  e.preventDefault()
                  jump(Number(pageInput) || 1)
                }}
              >
                <button
                  type="button"
                  aria-label="Previous page"
                  disabled={current <= 1}
                  onClick={() => jump(current - 1)}
                >
                  <ChevronLeft size={18} />
                </button>
                <label htmlFor={'pdf-page-' + id}>Page</label>
                <input
                  id={'pdf-page-' + id}
                  aria-label="Page number"
                  inputMode="numeric"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  onBlur={() => jump(Number(pageInput) || 1)}
                />
                of {pdf.numPages}
                <button
                  type="button"
                  aria-label="Next page"
                  disabled={current >= pdf.numPages}
                  onClick={() => jump(current + 1)}
                >
                  <ChevronRight size={18} />
                </button>
                {sheetLabel(labels?.[current - 1]) && (
                  <span
                    className="review-current-sheet truncate"
                    title={labels?.[current - 1] ?? undefined}
                  >
                    Sheet {sheetLabel(labels?.[current - 1])}
                  </span>
                )}
              </form>
              {openSheets.size > 0 && (
                <div className="review-feedback-jump-group">
                  <button
                    type="button"
                    className="review-feedback-jump"
                    onClick={() => {
                      const sheets = [...openSheets.keys()].sort(
                        (first, second) => first - second,
                      )
                      jump(sheets.find((page) => page > current) ?? sheets[0])
                    }}
                  >
                    <MapPin size={15} aria-hidden="true" /> Next open feedback
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label="Sheets with open feedback"
                        title="Sheets with open feedback"
                      >
                        <ChevronDown size={13} aria-hidden="true" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      sideOffset={8}
                      aria-label="Sheets with open feedback"
                    >
                      {[...openSheets]
                        .sort(([first], [next]) => first - next)
                        .map(([page, count]) => (
                          <DropdownMenuItem
                            key={page}
                            onSelect={() => jump(page)}
                          >
                            {sheetLabel(labels?.[page - 1]) ?? `Page ${page}`} ·{' '}
                            {count} open
                          </DropdownMenuItem>
                        ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )}{' '}
            </>
          ) : undefined
        }
        onReloadDocument={
          pdf && (comparing || !registerReload) ? () => void retry() : undefined
        }
        onDownloadMarkup={
          exportableMarks.length
            ? () => {
                setIncludeInternal(false)
                setKeepSize(false)
                setExportOpen(true)
              }
            : undefined
        }
        exportingMarkup={exportingMarkup}
      />
      {searchOpen && pdf && (
        <PdfSearch
          key={reload}
          pdf={pdf}
          labels={labels}
          onJump={jump}
          onClose={() => {
            setSearchOpen(false)
            root.current
              ?.querySelector<HTMLButtonElement>('[aria-label="Find in PDF"]')
              ?.focus()
          }}
        />
      )}
      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent
          size="md"
          className="lign-warm"
          onCloseAutoFocus={(event) => {
            const trigger = root.current?.querySelector<HTMLButtonElement>(
              '[data-export-markup]',
            )
            if (trigger && !trigger.disabled) {
              event.preventDefault()
              trigger.focus()
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Download marked-up PDF</DialogTitle>
            <DialogDescription>
              Choose which review notes to include and how they appear.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {review?.canExportInternal ? (
              <fieldset className="space-y-2">
                <legend className="mb-2 text-sm font-medium">Notes to include</legend>
                <label className="flex min-h-10 items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name={`export-notes-${id}`}
                    checked={!includeInternal}
                    onChange={() => setIncludeInternal(false)}
                  />
                  Shared notes only
                </label>
                <label className="flex min-h-10 items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name={`export-notes-${id}`}
                    checked={includeInternal}
                    onChange={() => setIncludeInternal(true)}
                  />
                  Include internal notes
                </label>
              </fieldset>
            ) : (
              <p className="text-sm">Shared notes only</p>
            )}
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Sheet layout</legend>
              <label className="flex min-h-10 items-center gap-2 text-sm">
                <input
                  type="radio"
                  name={`export-layout-${id}`}
                  checked={!keepSize}
                  onChange={() => setKeepSize(false)}
                />
                Notes beside each sheet
              </label>
              <label className="flex min-h-10 items-center gap-2 text-sm">
                <input
                  type="radio"
                  name={`export-layout-${id}`}
                  checked={keepSize}
                  onChange={() => setKeepSize(true)}
                />
                Original sheet size
              </label>
              {keepSize && (
                <p className="text-xs text-[var(--muted)]">
                  Open the PDF comments in your reader to see the full notes.
                </p>
              )}
            </fieldset>
            {!hasSharedMarkup && !includeInternal && (
              <p className="text-sm text-[var(--muted)]">This PDF has no shared notes.</p>
            )}
          </DialogBody>
          <DialogFooter>
            <Button
              data-modal-cancel
              variant="secondary"
              size="lg"
              onClick={() => setExportOpen(false)}
            >
              Cancel
            </Button>
            <Button
              data-modal-primary
              size="lg"
              disabled={!hasSharedMarkup && !includeInternal}
              onClick={() => void downloadMarkup()}
            >
              Download PDF
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {password ? (
        <form
          className="review-error"
          onSubmit={(e) => {
            e.preventDefault()
            password.submit(passwordText)
            setPasswordText('')
          }}
        >
          <p>This PDF is password protected.</p>
          <label htmlFor={'pdf-password-' + id}>PDF password</label>
          <input
            id={'pdf-password-' + id}
            type="password"
            autoComplete="off"
            value={passwordText}
            onChange={(e) => setPasswordText(e.target.value)}
          />
          {password.wrong && (
            <p role="alert">That password was not accepted.</p>
          )}
          <button type="submit">Unlock PDF</button>
        </form>
      ) : error ? (
        <div className="review-error" role="alert">
          <p>{error}</p>
          <button onClick={() => void retry()}>Retry preview</button>
          <a href={src} target="_blank" rel="noreferrer">
            Download original
          </a>
        </div>
      ) : !pdf ? (
        <div className="review-error" role="status">
          Opening PDF…
        </div>
      ) : (
        <>
          <div className="review-document-layout">
            {thumbnails && (
              <nav className="review-thumbnails" aria-label="PDF pages">
                {Array.from({ length: pdf.numPages }, (_, i) => (
                  <Thumbnail
                    key={String(reload) + ':' + i}
                    pdf={pdf}
                    page={i + 1}
                    label={sheetLabel(labels?.[i])}
                    selected={current === i + 1}
                    openFeedback={openSheets.get(i + 1)}
                    select={() => jump(i + 1)}
                  />
                ))}
              </nav>
            )}
            <div
              ref={scroll}
              className="review-scroll"
              data-review-scroll="pages"
              data-review-gestures={gestureEnabled || undefined}
              tabIndex={0}
              aria-label="Scrollable PDF pages"
            >
              <div className="review-pages">
                {Array.from({ length: pdf.numPages }, (_, i) => (
                  <PageSlot
                    key={String(reload) + ':' + i}
                    pdf={pdf}
                    page={i + 1}
                    size={size}
                    initial={first}
                    rotation={rotation}
                    overlay={
                      comparison?.overlay?.onPage === i + 1
                        ? comparison.overlay
                        : undefined
                    }
                    zoom={zoom}
                    review={review}
                    color={color}
                    strokeWidth={strokeWidth}
                  />
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
function useNear() {
  const ref = useRef<HTMLDivElement>(null),
    [near, setNear] = useState(false)
  useEffect(() => {
    if (!ref.current) return
    const observer = new IntersectionObserver(
      ([e]) => setNear(e.isIntersecting),
      { rootMargin: '700px' },
    )
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  return { ref, near }
}
function PageSlot({
  pdf,
  page,
  size,
  initial,
  rotation,
  overlay,
  zoom,
  review,
  color,
  strokeWidth,
}: {
  pdf: PDFDocumentProxy
  page: number
  size: { width: number; height: number }
  initial: { width: number; height: number }
  rotation: number
  overlay?: PdfComparison['overlay']
  zoom: Zoom
  review?: ReviewContext
  color: string
  strokeWidth: number
}) {
  const { ref, near } = useNear(),
    [proxy, setProxy] = useState<PDFPageProxy | null>(null),
    [error, setError] = useState(false),
    [dimensions, setDimensions] = useState(initial)
  useEffect(() => {
    if (!near || proxy) return
    let active = true
    void pdf
      .getPage(page)
      .then((p) => {
        if (active) {
          setProxy(p)
          const v = p.getViewport({ scale: 1 })
          setDimensions({ width: v.width, height: v.height })
        }
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [near, pdf, page, proxy])
  const rotated = rotation % 180 !== 0,
    w = rotated ? dimensions.height : dimensions.width,
    h = rotated ? dimensions.width : dimensions.height,
    scale =
      typeof zoom === 'number'
        ? zoom
        : zoom === 'page'
          ? Math.max(
              0.1,
              Math.min((size.width - 48) / w, (size.height - 64) / h),
            )
          : Math.max(0.1, Math.min(860, size.width - 48) / w),
    width = w * scale,
    height = h * scale
  return (
    <div ref={ref} data-pdf-page={page}>
      <p className="review-page-label">Page {page}</p>
      <div
        className="review-page"
        data-pdf-scale={scale}
        style={{ width, height }}
        role="group"
        aria-label={`PDF page ${page}`}
      >
        {error ? (
          <p role="alert">Page {page} could not be rendered.</p>
        ) : near && proxy ? (
          <PdfSurface page={proxy} scale={scale} rotation={rotation} />
        ) : (
          <div className="review-page-status" aria-hidden="true">
            Page {page}
          </div>
        )}
        {near && proxy && overlay && (
          <div
            className="review-pdf-overlay"
            aria-label="Revised sheet overlay"
            style={{ opacity: overlay.opacity }}
          >
            <PdfSurface
              page={overlay.page}
              scale={scale}
              rotation={rotation}
              text={false}
            />
          </div>
        )}
        {near && proxy && review && (
          <MarkupLayer
            key={review.versionFileId + ':' + page}
            review={review}
            page={page}
            rotation={rotation}
            color={color}
            strokeWidth={strokeWidth}
          />
        )}
      </div>
    </div>
  )
}
function PdfSurface({
  page,
  scale,
  rotation,
  text = true,
}: {
  page: PDFPageProxy
  scale: number
  rotation: number
  text?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null),
    [error, setError] = useState(false)
  const painted = useRef<{ page: PDFPageProxy; rotation: number } | null>(null)
  useEffect(() => {
    const parent = ref.current
    if (!parent) return
    setError(false)
    const canvas = document.createElement('canvas'),
      textDiv = document.createElement('div'),
      viewport = page.getViewport({
        scale,
        rotation: (page.rotate + rotation) % 360,
      }),
      dpr = Math.min(
        window.devicePixelRatio || 1,
        2,
        Math.sqrt(14000000 / (viewport.width * viewport.height)),
      ),
      context = canvas.getContext('2d')!
    canvas.width = Math.max(1, Math.round(viewport.width * dpr))
    canvas.height = Math.max(1, Math.round(viewport.height * dpr))
    canvas.style.width = viewport.width + 'px'
    canvas.style.height = viewport.height + 'px'
    canvas.setAttribute('aria-hidden', 'true')
    const previous = parent.querySelector('canvas')
    // Keep a scaled drawing visible until the new bitmap is ready.
    if (
      previous &&
      painted.current?.page === page &&
      painted.current.rotation === rotation
    ) {
      previous.style.width = canvas.style.width
      previous.style.height = canvas.style.height
      parent.replaceChildren(previous)
    } else {
      painted.current = null
      parent.replaceChildren()
    }
    textDiv.className = 'review-text-layer'
    textDiv.style.setProperty('--total-scale-factor', String(scale))
    textDiv.style.setProperty('--scale-factor', String(scale))
    let alive = true
    const render = page.render({
      canvas,
      canvasContext: context,
      viewport,
      transform: [dpr, 0, 0, dpr, 0, 0],
    })
    const layer = text
      ? new TextLayer({
          textContentSource: page.streamTextContent(),
          container: textDiv,
          viewport,
        })
      : null
    void render.promise
      .then(() => {
        if (!alive) return
        painted.current = { page, rotation }
        parent.replaceChildren(canvas)
        if (layer) {
          parent.append(textDiv)
          void layer.render().catch(() => {})
        }
      })
      .catch((e) => {
        if (alive && e.name !== 'RenderingCancelledException') setError(true)
      })
    return () => {
      alive = false
      render.cancel()
      layer?.cancel()
    }
  }, [page, scale, rotation, text])
  return (
    <>
      <div ref={ref} />
      {error && (
        <p role="alert" className="review-page-status">
          Preview failed. Download the original to view this page.
        </p>
      )}
    </>
  )
}
function Thumbnail({
  pdf,
  page,
  label,
  selected,
  openFeedback,
  select,
}: {
  pdf: PDFDocumentProxy
  page: number
  label: string | null
  selected: boolean
  openFeedback?: number
  select: () => void
}) {
  const { ref, near } = useNear(),
    [proxy, setProxy] = useState<PDFPageProxy | null>(null)
  useEffect(() => {
    if (!near || proxy) return
    let active = true
    void pdf
      .getPage(page)
      .then((p) => {
        if (active) setProxy(p)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [pdf, page, near, proxy])
  useEffect(() => {
    const thumbnail = ref.current
    const rail = thumbnail?.closest<HTMLElement>('.review-thumbnails')
    if (selected && rail && thumbnail) scrollWithin(rail, thumbnail, 'nearest')
  }, [selected, ref])
  const v = proxy?.getViewport({ scale: 1 })
  return (
    <div ref={ref}>
      <button
        className="review-thumbnail"
        type="button"
        aria-label={
          label ? `Go to sheet ${label} (page ${page})` : `Go to page ${page}`
        }
        aria-current={selected ? 'page' : undefined}
        onClick={select}
      >
        {near && proxy && v ? (
          <PdfSurface
            page={proxy}
            scale={84 / v.width}
            rotation={0}
            text={false}
          />
        ) : (
          <span style={{ height: 110 }}>PDF</span>
        )}
        {openFeedback && (
          <span
            className="review-thumbnail-feedback"
            title={`${openFeedback} open feedback`}
          >
            {openFeedback}
          </span>
        )}
        <span title={label ?? undefined}>{label ?? page}</span>
      </button>
    </div>
  )
}
