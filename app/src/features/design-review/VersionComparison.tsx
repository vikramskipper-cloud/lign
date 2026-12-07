import { Columns2 } from 'lucide-react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { usePdfOverlay } from './usePdfOverlay'
import { useCallback, useLayoutEffect, useState, type ReactNode } from 'react'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
  DialogBody,
  DialogHeader,
  DialogCloseFooter,
} from '@/ui/dialog'
import { useVersionFiles, type VersionFileRow } from '@/features/files/queries'
import { Viewer } from '@/features/files/Viewer'
import { viewerFor } from '@/features/files/mime'
import type { AssetVersionRow } from '@/features/design-workspace/queries'
import type { Zoom } from './ReviewToolbar'
import type { PdfComparison } from './pdfComparison'
import {
  matchSheets,
  sheetLabel,
  type SheetLabels,
  type SheetMatches,
} from './sheetMatching'

export function VersionComparison({
  versions,
  activeVersionId,
}: {
  versions: AssetVersionRow[]
  activeVersionId: string | null
}) {
  const current =
    versions.find((version) => version.id === activeVersionId) ?? versions[0]
  const sorted = [...versions].sort(
    (first, second) => first.sequence - second.sequence,
  )
  const previous = sorted
    .filter((version) => version.sequence < (current?.sequence ?? 0))
    .at(-1)
  const later = sorted.find(
    (version) => version.sequence > (current?.sequence ?? 0),
  )
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          className="review-compare-trigger"
          disabled={versions.length < 2}
        >
          <Columns2 size={16} aria-hidden="true" /> Compare versions
        </button>
      </DialogTrigger>
      <DialogContent size="xl" className="lign-warm review-compare-dialog">
        <DialogHeader>
          <DialogTitle>Compare design versions</DialogTitle>
          <DialogDescription>
            Compare revisions by matching the same sheet on both sides.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <SheetComparison
            versions={versions}
            earlierId={previous?.id ?? current?.id ?? ''}
            laterId={previous ? (current?.id ?? '') : (later?.id ?? '')}
          />
        </DialogBody>
        <DialogCloseFooter />
      </DialogContent>
    </Dialog>
  )
}

interface FocusedRedline {
  fileId: string
  annotationId: string
  page: number | null
}

export function SheetComparison({
  versions,
  earlierId,
  laterId,
  redline,
  children,
  onVerificationReady,
}: {
  versions: AssetVersionRow[]
  earlierId: string
  laterId: string
  redline?: FocusedRedline
  children?: (canVerify: boolean) => ReactNode
  onVerificationReady?: (ready: boolean) => void
}) {
  const [left, setLeft] = useState(earlierId)
  const [right, setRight] = useState(laterId)
  const [leftFile, setLeftFile] = useState('')
  const [rightFile, setRightFile] = useState('')
  const [leftLabels, setLeftLabels] = useState<SheetLabels | null>(null)
  const [rightLabels, setRightLabels] = useState<SheetLabels | null>(null)
  const [leftPage, setLeftPage] = useState(redline?.page ?? 1)
  const [rightPage, setRightPage] = useState(1)
  const [leftZoom, setLeftZoom] = useState<Zoom>('fit')
  const [rightZoom, setRightZoom] = useState<Zoom>('fit')
  const [driver, setDriver] = useState<'left' | 'right'>('left')
  const [linkSheets, setLinkSheets] = useState(true)
  const [linkZoom, setLinkZoom] = useState(true)
  const [leftDocument, setLeftDocument] = useState<PDFDocumentProxy | null>(
    null,
  )
  const [rightDocument, setRightDocument] = useState<PDFDocumentProxy | null>(
    null,
  )
  const [overlayEnabled, setOverlayEnabled] = useState(false)
  const [opacity, setOpacity] = useState(50)
  const [manual, setManual] = useState<SheetMatches>(() => new Map())

  const earlier = useVersionFiles(left)
  const later = useVersionFiles(right)
  const original = redline
    ? earlier.data?.find((file) => file.file.id === redline.fileId)
    : selectFile(earlier.data, leftFile)
  const revised = selectFile(later.data, rightFile, original)
  const bothPdf =
    viewerFor(original?.file.mime_type) === 'pdf' &&
    viewerFor(revised?.file.mime_type) === 'pdf'
  const sheetsReady = Boolean(bothPdf && leftLabels && rightLabels)
  const pairs =
    leftLabels && rightLabels
      ? matchSheets(leftLabels, rightLabels, manual)
      : manual
  const leftTarget = [...pairs].find(([, page]) => page === rightPage)?.[0]
  const rightTarget = pairs.get(leftPage)
  const matched = sheetsReady && rightTarget === rightPage
  const overlay = usePdfOverlay({
    earlier: leftDocument,
    later: rightDocument,
    earlierPage: leftPage,
    laterPage: rightPage,
    enabled: overlayEnabled && matched && left !== right,
  })
  const canVerify = Boolean(
    redline &&
    original &&
    revised &&
    left !== right &&
    (redline.page !== null
      ? matched && leftPage === redline.page
      : viewerFor(original.file.mime_type) ===
        viewerFor(revised.file.mime_type)),
  )

  useLayoutEffect(() => {
    onVerificationReady?.(canVerify)
  }, [canVerify, onVerificationReady])

  function resetMatches() {
    setManual(new Map())
    setDriver('left')
  }

  const changeLeftZoom = useCallback(
    (value: Zoom) => {
      setLeftZoom(value)
      if (linkZoom) setRightZoom(value)
    },
    [linkZoom],
  )
  const changeRightZoom = useCallback(
    (value: Zoom) => {
      setRightZoom(value)
      if (linkZoom) setLeftZoom(value)
    },
    [linkZoom],
  )

  function pairCurrentSheets() {
    setManual((previous) => {
      const next = new Map(
        [...previous].filter(
          ([from, to]) => from !== leftPage && to !== rightPage,
        ),
      )
      next.set(leftPage, rightPage)
      return next
    })
    setDriver('left')
  }

  return (
    <>
      <div className="review-compare-options">
        <label className="review-linked-scroll">
          <input
            type="checkbox"
            checked={linkSheets}
            disabled={!bothPdf}
            onChange={(event) => setLinkSheets(event.target.checked)}
          />
          Link sheets
        </label>
        <label className="review-linked-scroll">
          <input
            type="checkbox"
            checked={linkZoom}
            disabled={!bothPdf}
            onChange={(event) => {
              const enabled = event.target.checked
              if (enabled) {
                if (driver === 'left') setRightZoom(leftZoom)
                else setLeftZoom(rightZoom)
              }
              setLinkZoom(enabled)
            }}
          />
          Link zoom
        </label>
        {bothPdf && left !== right && (
          <label className="review-linked-scroll">
            <input
              type="checkbox"
              checked={overlayEnabled}
              onChange={(event) => setOverlayEnabled(event.target.checked)}
            />
            Overlay sheets
          </label>
        )}
        {overlayEnabled &&
          bothPdf &&
          left !== right &&
          (overlay?.page ? (
            <label className="review-linked-scroll">
              Revised sheet opacity
              <input
                type="range"
                min="0"
                max="100"
                value={opacity}
                onChange={(event) => setOpacity(Number(event.target.value))}
              />
              <span aria-hidden="true">{opacity}%</span>
            </label>
          ) : (
            <span role="status" className="text-xs text-[var(--muted)]">
              {overlay?.error ??
                (matched
                  ? 'Loading overlay…'
                  : 'Match the sheets to overlay them.')}
            </span>
          ))}
        {sheetsReady && (
          <>
            <button
              type="button"
              className="review-compare-trigger"
              onClick={pairCurrentSheets}
              disabled={matched}
            >
              Match these sheets
            </button>
            {manual.size > 0 && (
              <button
                type="button"
                className="auth-link min-h-10"
                onClick={resetMatches}
              >
                Clear manual matches
              </button>
            )}
            <span className="text-xs text-[var(--muted)]" aria-live="polite">
              {matched
                ? `Matched · ${sheetLabel(leftLabels?.[leftPage - 1]) ?? 'Page ' + leftPage} ↔ ${sheetLabel(rightLabels?.[rightPage - 1]) ?? 'Page ' + rightPage}`
                : 'No match for the displayed sheets. Find the same sheet on both sides, then match them.'}
            </span>
          </>
        )}
      </div>
      <div className="review-comparison">
        <ComparePane
          label="Earlier version"
          versionId={left}
          setVersion={
            redline
              ? undefined
              : (id) => {
                  setLeft(id)
                  setLeftFile('')
                  setLeftLabels(null)
                  setLeftPage(1)
                  resetMatches()
                }
          }
          versions={versions}
          files={earlier}
          selected={original}
          setFile={
            redline
              ? undefined
              : (id) => {
                  setLeftFile(id)
                  setLeftLabels(null)
                  setLeftPage(1)
                  resetMatches()
                }
          }
          focus={redline?.annotationId}
          onInteract={() => setDriver('left')}
          comparison={{
            zoom: leftZoom,
            onZoomChange: changeLeftZoom,
            initialPage: redline?.page ?? undefined,
            requestedPage:
              linkSheets && driver === 'right' ? leftTarget : undefined,
            onPageChange: setLeftPage,
            onSheetsChange: setLeftLabels,
            onDocumentChange: setLeftDocument,
            overlay: overlay?.page
              ? { onPage: leftPage, page: overlay.page, opacity: opacity / 100 }
              : undefined,
          }}
        />
        <ComparePane
          label="Later version"
          versionId={right}
          setVersion={
            redline
              ? undefined
              : (id) => {
                  setRight(id)
                  setRightFile('')
                  setRightLabels(null)
                  setRightPage(1)
                  resetMatches()
                }
          }
          versions={versions}
          files={later}
          selected={revised}
          setFile={(id) => {
            setRightFile(id)
            setRightLabels(null)
            setRightPage(1)
            resetMatches()
          }}
          onInteract={() => setDriver('right')}
          comparison={{
            zoom: rightZoom,
            onZoomChange: changeRightZoom,
            requestedPage:
              linkSheets && driver === 'left' ? rightTarget : undefined,
            onPageChange: setRightPage,
            onSheetsChange: setRightLabels,
            onDocumentChange: setRightDocument,
          }}
        />
      </div>
      {children?.(canVerify)}
    </>
  )
}

function selectFile(
  files: VersionFileRow[] | undefined,
  id: string,
  source?: VersionFileRow,
) {
  const matching =
    source &&
    files?.filter(
      (file) =>
        file.display_name &&
        file.display_name === source.display_name &&
        file.file.mime_type === source.file.mime_type,
    )
  return (
    files?.find((file) => file.id === id) ??
    (matching?.length === 1 ? matching[0] : undefined) ??
    files?.find((file) => file.role === 'primary') ??
    files?.[0]
  )
}

function ComparePane({
  label,
  versionId,
  setVersion,
  versions,
  files,
  selected,
  setFile,
  focus,
  onInteract,
  comparison,
}: {
  label: string
  versionId: string
  setVersion?: (id: string) => void
  versions: AssetVersionRow[]
  files: ReturnType<typeof useVersionFiles>
  selected: VersionFileRow | undefined
  setFile?: (id: string) => void
  focus?: string
  onInteract: () => void
  comparison: PdfComparison
}) {
  const sequence = versions.find(
    (version) => version.id === versionId,
  )?.sequence
  return (
    <section
      className="review-compare-pane"
      aria-label={label}
      onPointerDownCapture={onInteract}
      onWheelCapture={onInteract}
      onKeyDownCapture={onInteract}
    >
      <div className="review-compare-controls">
        {setVersion ? (
          <label>
            {label}
            <select
              value={versionId}
              onChange={(event) => setVersion(event.target.value)}
            >
              {versions.map((version) => (
                <option key={version.id} value={version.id}>
                  V{version.sequence}
                  {version.label ? ' · ' + version.label : ''}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <strong>
            {label} · V{sequence}
          </strong>
        )}
        {setFile && files.data?.length ? (
          <label>
            File
            <select
              value={selected?.id ?? ''}
              onChange={(event) => setFile(event.target.value)}
            >
              {files.data.map((file) => (
                <option key={file.id} value={file.id}>
                  {file.display_name ?? 'Drawing'}
                </option>
              ))}
            </select>
          </label>
        ) : (
          selected?.display_name && (
            <span className="truncate" title={selected.display_name}>
              {selected.display_name}
            </span>
          )
        )}
      </div>
      {files.isPending ? (
        <p className="p-3" role="status">
          Loading revision files…
        </p>
      ) : files.isError ? (
        <p className="p-3" role="alert">
          Could not load this revision’s files.
        </p>
      ) : selected ? (
        <Viewer
          key={selected.id}
          vf={selected}
          comparison={comparison}
          review={{
            workspaceId: selected.workspace_id,
            projectId: '',
            versionId,
            versionFileId: selected.id,
            workspaceHref: '',
            mode: null,
            onModeChange: () => {},
            canAnnotate: false,
            interactive: false,
            focusedAnnotationId: focus,
          }}
        />
      ) : (
        <p className="p-3">No drawing file available.</p>
      )}
    </section>
  )
}
