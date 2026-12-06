import { useId } from 'react'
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
} from 'lucide-react'
import { COLORS, type ReviewContext } from './model'
export type Zoom = 'fit' | 'page' | number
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
}) {
  const id = useId()
  return (
    <div
      className="review-toolbar"
      role="toolbar"
      aria-label="Drawing review tools"
    >
      {toggleThumbnails && (
        <button
          aria-label="Toggle page thumbnails"
          aria-pressed={thumbnails}
          onClick={toggleThumbnails}
        >
          <PanelLeft size={18} />
        </button>
      )}
      {toggleSearch && (
        <button
          type="button"
          aria-label="Find in PDF"
          aria-expanded={searchOpen}
          onClick={toggleSearch}
        >
          <Search size={18} />
        </button>
      )}
      {review?.canAnnotate && (
        <>
          <div className="review-tool-group">
            {[
              { mode: null, label: 'Select', Icon: MousePointer2 },
              { mode: 'point' as const, label: 'Pin', Icon: MapPin },
              { mode: 'region' as const, label: 'Rectangle', Icon: Square },
              { mode: 'pen' as const, label: 'Pen', Icon: PenLine },
              { mode: 'arrow' as const, label: 'Arrow', Icon: ArrowUpRight },
              { mode: 'ellipse' as const, label: 'Circle', Icon: Circle },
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
      <div className="review-view-tools">
        <label className="sr-only" htmlFor={'zoom-' + id}>
          Zoom
        </label>
        <select
          id={'zoom-' + id}
          aria-label="Zoom"
          value={zoom}
          onChange={(e) =>
            setZoom(
              ['fit', 'page'].includes(e.target.value)
                ? (e.target.value as Zoom)
                : Number(e.target.value),
            )
          }
        >
          <option value="fit">Fit width</option>
          <option value="page">Fit page</option>
          {[0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((z) => (
            <option key={z} value={z}>
              {z * 100}%
            </option>
          ))}
        </select>
        <button aria-label="Rotate clockwise" onClick={rotate}>
          <RotateCw size={18} />
        </button>
        <button
          aria-label={fullscreenActive ? 'Exit full screen' : 'Full screen'}
          onClick={fullscreen}
        >
          <Maximize size={18} />
        </button>
        {onDownloadMarkup && (
          <button
            type="button"
            aria-label={
              exportingMarkup
                ? 'Preparing marked-up PDF'
                : 'Download marked-up PDF'
            }
            title="Download PDF with pins, redlines and notes"
            data-export-markup
            aria-busy={exportingMarkup}
            disabled={exportingMarkup}
            onClick={onDownloadMarkup}
          >
            <FileDown size={18} />
            <span>
              {exportingMarkup ? 'Preparing PDF…' : 'Download with notes'}
            </span>
          </button>
        )}
        <a
          aria-label="Download original file"
          title="Download original file"
          href={src}
          download={title}
          target="_blank"
          rel="noreferrer"
        >
          <Download size={18} />
        </a>
      </div>
    </div>
  )
}
