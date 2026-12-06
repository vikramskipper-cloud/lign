import { useContext, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Upload, MoreHorizontal, Check } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogHeader,
  DialogFooter,
} from '@/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/ui/dropdown-menu'
import { useNavigationContext } from '@/shell/navigationContext'
import { planningFileAccept, planningRpc } from '@/features/planning/queries'
import FilePreview from '@/features/planning/FilePreview'
import {
  useLibrary,
  useLibraryItems,
  useLibraryAction,
  usePublicationDate,
  type LibraryItem,
  type LibraryView,
} from './queries'
import {
  LibrarySaveGuard,
  LibrarySaving,
  LibraryUnsaved,
} from './LibraryActivity'
import {
  CollectionForm,
  CollectionSettings,
  ItemForm,
  SaveError,
} from './LibraryEditors'
import { ReviewControls, statusLabel } from './LibraryReviewControls'
import { LibraryCatalog } from './LibraryCatalog'
import { LibraryItems } from './LibraryItems'
import { libraryCategoryLabel, whatToAdd } from './libraryModel'
import { useCollectionUpload } from './useCollectionUpload'
import './library.css'
export function Component() {
  const scope = useNavigationContext(),
    [params] = useSearchParams()
  return (
    <LibrarySaveGuard
      key={(scope.organizationId ?? '') + (params.get('collection') ?? '')}
    >
      <LibraryPage />
    </LibrarySaveGuard>
  )
}
type Editor = {
  type: 'create' | 'settings' | 'item' | 'submit' | 'delete' | 'remove'
  item?: LibraryItem
  intent?: 'link' | 'note'
  focus?: string
  replace?: boolean
} | null
function LibraryPage() {
  const scope = useNavigationContext(),
    org = scope.organizationId ?? '',
    [params, setParams] = useSearchParams(),
    query = useLibrary(org)
  const [editor, setEditor] = useState<Editor>(null),
    [reviewNote, setReviewNote] = useState(''),
    [dragging, setDragging] = useState(false),
    dropDepth = useRef(0),
    fileInput = useRef<HTMLInputElement>(null)
  const saving = useContext(LibrarySaving),
    unsaved = useContext(LibraryUnsaved),
    action = useLibraryAction()
  const all = query.data?.collections ?? [],
    id = params.get('collection') ?? '',
    collection = all.find((c) => c.id === id),
    admin = Boolean(query.data?.canManage)
  const rawView = params.get('view'),
    view: LibraryView =
      rawView === 'contributions'
        ? 'contributions'
        : rawView === 'review' && admin
          ? 'review'
          : 'published'
  const published = Boolean(
      collection?.published &&
      (params.get('mode') !== 'working' ||
        !collection.canSeeDraft ||
        collection.status === 'published'),
    ),
    draft = Boolean(collection?.canSeeDraft && !published),
    items = useLibraryItems(collection?.id ?? '', draft),
    display = published ? collection?.published : collection,
    canEdit = Boolean(draft && collection?.canEdit),
    contentReady = Boolean(items.data && !items.isLoading && !items.isError),
    publication = usePublicationDate(id, published)
  const uploads = useCollectionUpload(org, id, items.data?.length ?? 0),
    busy = saving || unsaved
  const dropFiles = useRef(uploads.add)
  dropFiles.current = uploads.add
  useEffect(() => {
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files') || e.defaultPrevented) return
      e.preventDefault()
      e.dataTransfer.dropEffect =
        canEdit && !saving && !editor ? 'copy' : 'none'
    }
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files') || e.defaultPrevented) return
      e.preventDefault()
      if (canEdit && !saving && !editor)
        dropFiles.current(Array.from(e.dataTransfer.files))
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [canEdit, saving, editor])
  const update = (values: Record<string, string | null>, replace = false) => {
    const next = new URLSearchParams(params)
    next.set('org', org)
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    setParams(next, { replace, preventScrollReset: true })
  }
  const back = () => {
    update({ collection: null, item: null, mode: null, setup: null })
    setEditor(null)
    window.scrollTo(0, 0)
  }
  const close = () => {
    if (saving) return
    setEditor(null)
  }
  const transition = async (kind: string, note = '') => {
    if (!collection) return false
    const r = await action.run(() =>
      planningRpc('transition_library_collection', {
        p_collection_id: collection.id,
        p_expected_version: collection.edit_version,
        p_action: kind,
        p_note: note,
      }),
    )
    return r.ok
  }
  const revise = async () => {
    if (!collection) return
    if (collection.status !== 'published' || (await transition('revise'))) {
      update({ mode: 'working', setup: null, view: 'contributions' })
      setEditor(null)
    }
  }
  const openSettings = (focus: string) => setEditor({ type: 'settings', focus })
  const editorTitle =
    editor?.type === 'create'
      ? 'New collection'
      : editor?.type === 'settings'
        ? 'Collection settings'
        : editor?.type === 'submit'
          ? `Submit '${collection?.title}' for review?`
          : editor?.type === 'delete'
            ? 'Delete draft?'
            : editor?.type === 'remove'
              ? 'Remove item?'
              : editor?.item
                ? canEdit
                  ? 'Edit item'
                  : 'View item'
                : editor?.intent === 'link'
                  ? 'Add a link'
                  : 'Write a note'
  if (scope.isLoading || query.isLoading)
    return (
      <p className="library-page" role="status">
        Loading library…
      </p>
    )
  if (scope.isError || query.isError || !org)
    return (
      <div className="library-page">
        <h1>Library unavailable</h1>
        <p role="alert">Check your organisation access or try again.</p>
        <button className="library-text" onClick={() => void query.refetch()}>
          Retry
        </button>
      </div>
    )
  return (
    <div
      className={
        'lign-warm library-page' +
        (id ? ' library-collection-page' : '') +
        (dragging ? ' library-dragging' : '')
      }
      onDragEnter={(e) => {
        if (canEdit && !editor && e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          dropDepth.current++
          setDragging(true)
        }
      }}
      onDragLeave={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          dropDepth.current = Math.max(0, dropDepth.current - 1)
          if (!dropDepth.current) setDragging(false)
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          e.dataTransfer.dropEffect =
            canEdit && !saving && !editor ? 'copy' : 'none'
        }
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDragging(false)
        dropDepth.current = 0
        if (canEdit && !saving && !editor)
          uploads.add(Array.from(e.dataTransfer.files))
      }}
    >
      {!id ? (
        <LibraryCatalog
          key={org + '-' + view}
          org={org}
          collections={all}
          admin={admin}
          view={view}
          setView={(v) => update({ view: v, tag: null })}
          onNew={() => setEditor({ type: 'create' })}
          params={params}
          onFilters={(q, kind, tag) =>
            update(
              {
                q: q || null,
                kind: kind === 'all' ? null : kind,
                tag: tag || null,
              },
              true,
            )
          }
        />
      ) : !collection || !display ? (
        <section className="library-empty">
          <button className="library-text" onClick={back}>
            ← Library
          </button>
          <h1>Collection unavailable</h1>
          <p>
            This collection may have been removed or you may not have access.
          </p>
        </section>
      ) : (
        <>
          <Link
            className="library-back"
            to={'/library?' + new URLSearchParams({ org, view }).toString()}
          >
            ← Library
          </Link>
          <header className="library-heading library-collection-heading">
            <div>
              <h1>{display.title}</h1>
              <div className="library-meta">
                {!published && (
                  <>
                    <span
                      className={
                        'library-status' +
                        (collection.status === 'changes_requested'
                          ? ' changes'
                          : '')
                      }
                    >
                      {statusLabel[collection.status]}
                    </span>
                    <span>·</span>
                  </>
                )}
                <span>{libraryCategoryLabel(display.kind)}</span>
                <span>·</span>
                <span>{collection.authorName || 'Organisation member'}</span>
                <span>·</span>
                {published ? (
                  <span>
                    {publication.isError
                      ? 'Publication date unavailable'
                      : publication.data
                        ? 'Published ' +
                          new Date(publication.data).toLocaleDateString(
                            undefined,
                            { day: 'numeric', month: 'short', year: 'numeric' },
                          )
                        : 'Published'}
                  </span>
                ) : (
                  <span role="status" className={busy ? '' : 'library-saved'}>
                    {busy ? (
                      'Saving…'
                    ) : (
                      <>
                        <Check size={13} aria-hidden="true" /> Saved
                      </>
                    )}
                  </span>
                )}
              </div>
            </div>
            <div className="library-header-actions">
              {(canEdit || (collection.canSeeDraft && published)) && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      className="library-icon"
                      aria-label="Collection settings"
                      disabled={busy}
                    >
                      <MoreHorizontal size={21} />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    className="lign-warm management-popover library-menu"
                  >
                    {canEdit ? (
                      <>
                        <DropdownMenuItem
                          onSelect={() => openSettings('title')}
                        >
                          Rename
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => openSettings('kind')}>
                          Change category
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => openSettings('description')}
                        >
                          Description & tags
                        </DropdownMenuItem>
                        {!collection.published && (
                          <DropdownMenuItem
                            onSelect={() => setEditor({ type: 'delete' })}
                          >
                            Delete draft
                          </DropdownMenuItem>
                        )}
                      </>
                    ) : (
                      <DropdownMenuItem onSelect={() => void revise()}>
                        {collection.status === 'published'
                          ? 'Edit'
                          : 'Open draft revision'}
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {canEdit && (
                <span
                  title={
                    !items.data?.length ? 'Add at least one item' : undefined
                  }
                >
                  <button
                    className="library-primary"
                    disabled={busy || !contentReady || !items.data?.length}
                    onClick={() => {
                      setReviewNote('')
                      setEditor({ type: 'submit' })
                    }}
                  >
                    Submit for review
                  </button>
                </span>
              )}
              {draft && collection.status === 'in_review' && (
                <button
                  className="library-text"
                  disabled={busy}
                  onClick={() => void transition('withdraw')}
                >
                  Withdraw
                </button>
              )}
            </div>
          </header>
          {draft && collection.status === 'changes_requested' && (
            <p className="library-feedback">
              <strong>Changes requested</strong>
              {collection.review_note && <> · {collection.review_note}</>}
            </p>
          )}
          {published && display.description && (
            <p className="library-description">{display.description}</p>
          )}
          {canEdit && (
            <section
              className="library-dropzone"
              aria-label="Add collection content"
            >
              <Upload size={25} aria-hidden="true" />
              <p>Drop files here or</p>
              <div>
                <button
                  className="library-secondary"
                  disabled={saving || !contentReady}
                  onClick={() => fileInput.current?.click()}
                >
                  Browse files
                </button>
                <button
                  className="library-secondary"
                  disabled={saving}
                  onClick={() => setEditor({ type: 'item', intent: 'link' })}
                >
                  Add a link
                </button>
                <button
                  className="library-secondary"
                  disabled={saving}
                  onClick={() => setEditor({ type: 'item', intent: 'note' })}
                >
                  Write a note
                </button>
              </div>
              <p className="library-muted">{whatToAdd(collection.kind)}</p>
              <input
                ref={fileInput}
                type="file"
                hidden
                multiple
                accept={planningFileAccept}
                aria-label="Choose files"
                onChange={(e) => {
                  uploads.add(Array.from(e.target.files ?? []))
                  e.target.value = ''
                }}
              />
            </section>
          )}
          <SaveError error={uploads.error || action.error} />
          <LibraryItems
            items={items.data ?? []}
            loading={items.isLoading}
            error={items.isError}
            retry={() => void items.refetch()}
            canEdit={canEdit}
            focusedId={params.get('item') ?? ''}
            tags={display.tags ?? []}
            edit={(item, replace) => setEditor({ type: 'item', item, replace })}
            remove={(item) => setEditor({ type: 'remove', item })}
            uploads={uploads.entries}
            retryUploads={uploads.retry}
            removeUpload={uploads.remove}
            busy={saving}
          />
          {draft &&
            collection.status === 'in_review' &&
            collection.canSeeDraft && (
              <ReviewControls collection={collection} busy={busy} />
            )}
        </>
      )}
      <Dialog
        open={Boolean(editor)}
        onOpenChange={(open) => {
          if (!open) close()
        }}
      >
        <DialogContent
          size={editor?.type === 'delete' || editor?.type === 'remove' ? 'sm' : 'md'}
          placement={editor?.type === 'item' ? 'drawer' : 'modal'}
          className="lign-warm library-dialog"
          dirty={unsaved}
          dismissDisabled={saving}
          tone={
            editor?.type === 'delete' || editor?.type === 'remove'
              ? 'danger'
              : 'default'
          }
          confirm={editor?.type === 'delete' || editor?.type === 'remove'}
        >
          <DialogHeader>
            <DialogTitle>
              {editor?.type === 'delete'
                ? 'Delete draft?'
                : editor?.type === 'remove'
                  ? 'Remove item?'
                  : editorTitle}
            </DialogTitle>
            {editor?.type === 'create' && (
              <DialogDescription>
                Choose a title and category for your draft collection.
              </DialogDescription>
            )}
          </DialogHeader>
          <DialogBody>
            {editor?.type === 'create' ? (
              <>
                <CollectionForm
                  org={org}
                  onCancel={close}
                  onSaved={(newId) => {
                    setEditor(null)
                    update({
                      collection: newId,
                      view: 'contributions',
                      mode: 'working',
                      setup: null,
                      item: null,
                    })
                    window.scrollTo(0, 0)
                  }}
                />
              </>
            ) : editor?.type === 'settings' && collection ? (
              <CollectionSettings
                key={collection.id}
                org={org}
                collection={collection}
                focus={editor.focus}
              />
            ) : editor?.type === 'item' && collection ? (
              canEdit ? (
                <ItemForm
                  key={editor.item?.id ?? editor.intent}
                  org={org}
                  collection={collection}
                  item={
                    items.data?.find((i) => i.id === editor.item?.id) ?? editor.item
                  }
                  intent={editor.intent}
                  replace={editor.replace}
                  onSaved={() => setEditor(null)}
                  editTags={() => openSettings('description')}
                />
              ) : editor.item ? (
                <ReadItem item={editor.item} />
              ) : null
            ) : editor?.type === 'submit' && collection ? (
              <div className="library-form">
                <p className="library-muted">
                  {items.data?.length ?? 0} items ·{' '}
                  {libraryCategoryLabel(collection.kind)}
                </p>
                <label>
                  Note for reviewer (optional)
                  <textarea
                    aria-label="Note for reviewer"
                    maxLength={3000}
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    disabled={saving}
                  />
                </label>
                <SaveError error={action.error} />
                <DialogFooter>
                  <button
                    data-modal-cancel
                    className="library-text"
                    disabled={saving}
                    onClick={close}
                  >
                    Cancel
                  </button>
                  <button
                    data-modal-primary
                    className="library-primary"
                    disabled={busy}
                    onClick={async () => {
                      if (await transition('submit', reviewNote)) setEditor(null)
                    }}
                  >
                    Submit for review
                  </button>
                </DialogFooter>
              </div>
            ) : editor?.type === 'delete' && collection ? (
              <Confirm
                message={`'${collection.title}' will be removed from your drafts.`}
                busy={saving}
                error={action.error}
                cancel={close}
                label="Delete draft"
                confirm={async () => {
                  const r = await action.run(() =>
                    planningRpc('save_library_collection', {
                      p_organization_id: org,
                      p_id: collection.id,
                      p_expected_version: collection.edit_version,
                      p_title: collection.title,
                      p_kind: collection.kind,
                      p_description: collection.description,
                      p_archive: true,
                    }),
                  )
                  if (r.ok) back()
                }}
              />
            ) : editor?.type === 'remove' && collection && editor.item ? (
              <Confirm
                message={`'${editor.item.title}' will be removed from this collection.`}
                busy={saving}
                error={action.error}
                cancel={close}
                label="Remove"
                confirm={async () => {
                  const item =
                    items.data?.find((i) => i.id === editor.item?.id) ?? editor.item!
                  const r = await action.run(() =>
                    planningRpc('save_library_item', {
                      p_collection_id: collection.id,
                      p_id: item.id,
                      p_expected_version: item.edit_version,
                      p_title: item.title,
                      p_description: item.description,
                      p_url: item.url,
                      p_file_id: item.file_id,
                      p_archive: true,
                    }),
                  )
                  if (r.ok) setEditor(null)
                }}
              />
            ) : null}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </div>
  )
}
function Confirm({
  message,
  busy,
  error,
  cancel,
  label,
  confirm,
}: {
  message: string
  busy: boolean
  error: string
  cancel: () => void
  label: string
  confirm: () => Promise<void>
}) {
  return (
    <div className="library-form">
      <p>{message}</p>
      <SaveError error={error} />
      <DialogFooter>
        <button data-modal-cancel className="library-text" disabled={busy} onClick={cancel}>
          Cancel
        </button>
        <button
          className="library-primary"
          disabled={busy}
          data-modal-primary
          onClick={() => void confirm()}
        >
          {label}
        </button>
      </DialogFooter>
    </div>
  )
}
function ReadItem({ item }: { item: LibraryItem }) {
  return (
    <div className="library-read-item">
      {item.description && <p>{item.description}</p>}
      {item.file && <FilePreview file={item.file} />}
      {item.url && (
        <a
          className="library-text"
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {item.url} ↗
        </a>
      )}
    </div>
  )
}
