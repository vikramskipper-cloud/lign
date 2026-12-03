import { useState, useRef } from 'react'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/ui/dialog'
import { useVersionFiles } from '@/features/files/queries'
import { Viewer } from '@/features/files/Viewer'
import type { AssetVersionRow } from '@/features/design-workspace/queries'
export function VersionComparison({
  versions,
  activeVersionId,
}: {
  versions: AssetVersionRow[]
  activeVersionId: string | null
}) {
  const [open, setOpen] = useState(false),
    [left, setLeft] = useState(''),
    [right, setRight] = useState(''),
    [linked, setLinked] = useState(false),
    container = useRef<HTMLDivElement>(null),
    syncing = useRef(false)
  const launch = () => {
    const current =
        versions.find((v) => v.id === activeVersionId) ?? versions[0],
      sorted = [...versions].sort((a, b) => a.sequence - b.sequence),
      previous = sorted
        .filter((v) => v.sequence < (current?.sequence ?? 0))
        .at(-1),
      later = sorted.find((v) => v.sequence > (current?.sequence ?? 0))
    setLeft(previous?.id ?? current?.id ?? '')
    setRight(previous ? (current?.id ?? '') : (later?.id ?? ''))
    setOpen(true)
  }
  return (
    <>
      <button
        className="review-compare-trigger"
        disabled={versions.length < 2}
        onClick={launch}
      >
        Compare versions
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="lign-warm review-compare-dialog">
          <DialogTitle>Compare design versions</DialogTitle>
          <DialogDescription>
            Only versions you can access are listed. Original files and review
            marks stay unchanged.
          </DialogDescription>
          <label className="review-linked-scroll">
            <input
              type="checkbox"
              checked={linked}
              onChange={(e) => setLinked(e.target.checked)}
            />
            Link scrolling
          </label>
          <div
            ref={container}
            className="review-comparison"
            onScrollCapture={(e) => {
              if (
                !linked ||
                syncing.current ||
                !(e.target instanceof HTMLElement) ||
                e.target.dataset.reviewScroll !== 'pages'
              )
                return
              const source = e.target,
                canvases = container.current?.querySelectorAll<HTMLElement>(
                  '[data-review-scroll=pages]',
                )
              if (!canvases) return
              syncing.current = true
              for (const el of canvases)
                if (el !== source) {
                  el.scrollTop =
                    (source.scrollTop /
                      Math.max(1, source.scrollHeight - source.clientHeight)) *
                    (el.scrollHeight - el.clientHeight)
                  el.scrollLeft =
                    (source.scrollLeft /
                      Math.max(1, source.scrollWidth - source.clientWidth)) *
                    (el.scrollWidth - el.clientWidth)
                }
              requestAnimationFrame(() => {
                syncing.current = false
              })
            }}
          >
            <ComparePane
              label="Earlier version"
              versionId={left}
              setVersion={setLeft}
              versions={versions}
            />
            <ComparePane
              label="Later version"
              versionId={right}
              setVersion={setRight}
              versions={versions}
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
function ComparePane({
  label,
  versionId,
  setVersion,
  versions,
}: {
  label: string
  versionId: string
  setVersion: (s: string) => void
  versions: AssetVersionRow[]
}) {
  const files = useVersionFiles(versionId || undefined),
    [fileId, setFileId] = useState(''),
    selected =
      files.data?.find((f) => f.id === fileId) ??
      files.data?.find((f) => f.role === 'primary') ??
      files.data?.[0]
  return (
    <section className="review-compare-pane" aria-label={label}>
      <div className="review-compare-controls">
        <label>
          {label}
          <select
            value={versionId}
            onChange={(e) => {
              setVersion(e.target.value)
              setFileId('')
            }}
          >
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                v{v.sequence}
                {v.label ? ' · ' + v.label : ''}
              </option>
            ))}
          </select>
        </label>
        {!!files.data?.length && (
          <label>
            File
            <select
              value={selected?.id ?? ''}
              onChange={(e) => setFileId(e.target.value)}
            >
              {files.data.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.display_name ?? 'Drawing'}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {files.isPending ? (
        <p role="status">Loading version files…</p>
      ) : files.isError ? (
        <p role="alert">Could not load this version’s files.</p>
      ) : selected ? (
        <Viewer
          key={selected.id}
          vf={selected}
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
          }}
        />
      ) : (
        <p>No files in this version.</p>
      )}
    </section>
  )
}
