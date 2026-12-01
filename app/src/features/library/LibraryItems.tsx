import { useEffect } from 'react'
import { Link2, StickyNote, File, MoreHorizontal } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/ui/dropdown-menu'
import { relative } from '@/lib/formatDate'
import { LibraryCover } from './LibraryCatalog'
import { sourceDomain } from './libraryModel'
import type { LibraryItem } from './queries'
import type { PendingUpload } from './useCollectionUpload'
export function LibraryItems({
  items,
  loading,
  error,
  retry,
  canEdit,
  focusedId,
  tags,
  edit,
  remove,
  uploads,
  retryUploads,
  removeUpload,
  busy,
}: {
  items: LibraryItem[]
  loading: boolean
  error: boolean
  retry: () => void
  canEdit: boolean
  focusedId: string
  tags: string[]
  edit: (item: LibraryItem, replace?: boolean) => void
  remove: (item: LibraryItem) => void
  uploads: PendingUpload[]
  retryUploads: () => void
  removeUpload: (id: string) => void
  busy: boolean
}) {
  useEffect(() => {
    if (loading || !focusedId) return
    document.getElementById('library-item-' + focusedId)?.focus()
  }, [focusedId, loading])
  if (loading) return <p role="status">Loading items…</p>
  if (error)
    return (
      <p role="alert">
        Could not load collection items.{' '}
        <button className="library-text" onClick={retry}>
          Retry
        </button>
      </p>
    )
  if (!items.length && !uploads.length) return null
  return (
    <section className="library-items" aria-label="Collection items">
      <header>
        <h2>
          {items.length} {items.length === 1 ? 'item' : 'items'}
        </h2>
        {canEdit && <p>Click an item to edit its title, notes and tags</p>}
      </header>
      <ul>
        {items.map((item) => {
          const type = item.file
              ? item.file.mime.startsWith('image/')
                ? 'Image'
                : 'File'
              : item.url
                ? 'Link'
                : 'Note',
            detail = item.url
              ? sourceDomain(item.url)
              : item.file
                ? 'uploaded ' +
                  (item.created_at
                    ? relative(item.created_at)
                    : 'to this collection')
                : 'Project guidance'
          const Icon = item.url ? Link2 : item.file ? File : StickyNote
          return (
            <li
              key={item.id}
              className="library-item-row"
              id={'library-item-' + item.id}
              tabIndex={-1}
            >
              <button
                className="library-item-main"
                aria-label={(canEdit ? 'Edit ' : 'View ') + item.title}
                onClick={() => edit(item)}
              >
                <span className="library-item-thumbnail">
                  {item.file?.mime.startsWith('image/') ? (
                    <LibraryCover file={item.file} kind="inspiration" />
                  ) : (
                    <Icon size={22} aria-hidden="true" />
                  )}
                </span>
                <span className="library-item-copy">
                  <strong>{item.title}</strong>
                  <small>
                    {type} · {detail}
                  </small>
                </span>
              </button>
              {!!tags.length && (
                <div className="library-item-tags">
                  {tags.slice(0, 3).map((t) => (
                    <span className="library-tag" key={t}>
                      {t}
                    </span>
                  ))}
                </div>
              )}
              {canEdit && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      className="library-icon"
                      aria-label={'Actions for ' + item.title}
                      disabled={busy}
                    >
                      <MoreHorizontal size={19} />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    className="lign-warm management-popover library-menu"
                  >
                    <DropdownMenuItem onSelect={() => edit(item)}>
                      Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => edit(item, true)}>
                      Replace
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => remove(item)}>
                      Remove
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </li>
          )
        })}
        {uploads.map((entry) => (
          <li key={entry.id} className="library-item-row library-upload-row">
            <span className="library-item-thumbnail">
              <File size={22} />
            </span>
            <div className="library-item-copy">
              <strong>{entry.file.name}</strong>
              <small>
                {entry.state === 'failed'
                  ? 'Upload failed'
                  : entry.state === 'queued'
                    ? 'Waiting to upload…'
                    : 'Uploading…'}
              </small>
              {entry.state !== 'failed' && (
                <progress aria-label={'Uploading ' + entry.file.name} />
              )}
              {entry.error && (
                <p className="library-error" role="alert">
                  {entry.error}
                </p>
              )}
            </div>
            {entry.state === 'failed' && !busy && (
              <>
                <button className="library-text" onClick={retryUploads}>
                  Retry
                </button>
                <button
                  className="library-text"
                  onClick={() => removeUpload(entry.id)}
                >
                  Remove
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
