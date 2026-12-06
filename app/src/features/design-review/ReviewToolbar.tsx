import { useId, type ReactNode } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu'
import {
  MousePointer2,
  MapPin,
  Square,
  PenLine,
  ArrowUpRight,
  Circle,
  Highlighter,
  RotateCw,
  Maximize,
  Download,
  FileDown,
  PanelLeft,
  Search,
  ChevronDown,
  MoreHorizontal,
  RefreshCw,
} from 'lucide-react'
import { COLORS, type ReviewContext } from './model'
import { ReviewSelect } from './ReviewSelect'
export type Zoom = 'fit' | 'page' | number
const ZOOM_OPTIONS: { value: Zoom; label: string }[] = [
  { value: 'fit', label: 'Fit width' },
  { value: 'page', label: 'Fit page' },
  ...[0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((value) => ({
    value,
    label: `${value * 100}%`,
  })),
]
export function ReviewToolbar({
  review,
  zoom,
  setZoom,
  rotate,
  color,
  setColor,
  strokeWidth,
  setStrokeWidth,
  src,
  title,
  fullscreen,
  fullscreenActive,
  thumbnails,
  toggleThumbnails,
  toggleSearch,
  searchOpen,
  onDownloadMarkup,
  exportingMarkup,
  navigation,
  onReloadDocument,
}: {
  review?: ReviewContext
  zoom: Zoom
  setZoom: (v: Zoom) => void
  rotate: () => void
  color: string
  setColor: (s: string) => void
  strokeWidth: number
  setStrokeWidth: (n: number) => void
  src: string
  title: string
  fullscreen: () => void
  fullscreenActive?: boolean
  thumbnails?: boolean
  toggleThumbnails?: () => void
  toggleSearch?: () => void
  searchOpen?: boolean
  onDownloadMarkup?: () => void
  exportingMarkup?: boolean
  navigation?: ReactNode
  onReloadDocument?: () => void
}) {
  const id = useId()
  const zoomOptions =
    typeof zoom === 'number' &&
    !ZOOM_OPTIONS.some((option) => option.value === zoom)
      ? [...ZOOM_OPTIONS, { value: zoom, label: `${Math.round(zoom * 100)}%` }]
      : ZOOM_OPTIONS
  return (
    <div
      className="review-toolbar"
      role="toolbar"
      aria-label="Drawing review tools"
    >
      {toggleThumbnails && (
        <button
          aria-label="Toggle page thumbnails"
          title="Toggle page thumbnails"
          aria-pressed={thumbnails}
          onClick={toggleThumbnails}
        >
          <PanelLeft size={18} />
        </button>
      )}
      {toggleThumbnails && review?.canAnnotate && (
        <span className="review-toolbar-divider" aria-hidden="true" />
      )}
      {review?.canAnnotate && (
        <>
          <div className="review-tool-group review-markup-strip">
            {[
              { mode: null, label: 'Select', Icon: MousePointer2 },
              { mode: 'point' as const, label: 'Pin comment', Icon: MapPin },
              { mode: 'region' as const, label: 'Rectangle', Icon: Square },
              { mode: 'pen' as const, label: 'Draw', Icon: PenLine },
              { mode: 'arrow' as const, label: 'Arrow', Icon: ArrowUpRight },
              { mode: 'ellipse' as const, label: 'Ellipse', Icon: Circle },
              {
                mode: 'highlight' as const,
                label: 'Highlight',
                Icon: Highlighter,
              },
            ].map(({ mode, label, Icon }) => (
              <button
                key={label}
                aria-label={label}
                title={label}
                aria-pressed={review.mode === mode}
                onClick={() => review.onModeChange(mode)}
              >
                <Icon size={18} />
              </button>
            ))}
          </div>
          {review.mode && (
            <div className="review-tool-group">
              <label className="sr-only" htmlFor={'markup-color-' + id}>
                Markup colour
              </label>
              <select
                id={'markup-color-' + id}
                aria-label="Markup colour"
                value={color}
                onChange={(e) => setColor(e.target.value)}
              >
                {COLORS.map((c, i) => (
                  <option key={c} value={c}>
                    {['Orange', 'Red', 'Blue', 'Green', 'Purple'][i]}
                  </option>
                ))}
              </select>
              {review.mode !== 'point' && (
                <>
                  <label className="sr-only" htmlFor={'markup-width-' + id}>
                    Line thickness
                  </label>
                  <select
                    id={'markup-width-' + id}
                    aria-label="Line thickness"
                    value={strokeWidth}
                    onChange={(e) => setStrokeWidth(Number(e.target.value))}
                  >
                    {[1, 2, 4, 6].map((w) => (
                      <option key={w} value={w}>
                        {w} px
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
          )}
        </>
      )}
      {toggleSearch && review?.canAnnotate && (
        <span className="review-toolbar-divider" aria-hidden="true" />
      )}
      {toggleSearch && (
        <button
          type="button"
          aria-label="Find in PDF"
          title="Find in PDF"
          aria-expanded={searchOpen}
          onClick={toggleSearch}
        >
          <Search size={18} />
        </button>
      )}
      <div className="review-view-tools">
        {navigation}
        {navigation && (
          <span className="review-toolbar-divider" aria-hidden="true" />
        )}

        <ReviewSelect
          label="Zoom"
          className="review-download-trigger"
          value={zoom}
          options={zoomOptions}
          onChange={setZoom}
        />
        <button
          aria-label="Rotate clockwise"
          title="Rotate clockwise"
          onClick={rotate}
        >
          <RotateCw size={18} />
        </button>
        <button
          aria-label={fullscreenActive ? 'Exit full screen' : 'Full screen'}
          title={fullscreenActive ? 'Exit full screen' : 'Full screen'}
          onClick={fullscreen}
        >
          <Maximize size={18} />
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="review-download-trigger"
              title="Download"
              data-export-markup
              aria-busy={exportingMarkup}
            >
              <Download size={17} aria-hidden="true" /> Download{' '}
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={8}>
            <DropdownMenuItem asChild>
              <a href={src} download={title} target="_blank" rel="noreferrer">
                <Download size={16} /> Download
              </a>
            </DropdownMenuItem>
            {onDownloadMarkup && (
              <DropdownMenuItem
                disabled={exportingMarkup}
                onSelect={onDownloadMarkup}
              >
                <FileDown size={16} />{' '}
                {exportingMarkup ? 'Preparing PDF…' : 'Download with notes'}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {onReloadDocument && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Document actions"
                title="Document actions"
              >
                <MoreHorizontal size={18} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={8}>
              <DropdownMenuItem onSelect={onReloadDocument}>
                <RefreshCw size={16} /> Reload document
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  )
}
