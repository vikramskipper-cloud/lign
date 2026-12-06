import { useRef, useState } from 'react'
import { DialogFooter } from '@/ui/dialog'
import { planningRpc, planningFileAccept } from '@/features/planning/queries'
import {
  useLibraryAction,
  uploadLibrary,
  type Collection,
  type LibraryItem,
} from './queries'
import { useLibraryDirty } from './LibraryActivity'
import { useLibraryAutosave } from './useLibraryAutosave'
import {
  libraryCategories,
  categoryHints,
  collectionExamples,
} from './libraryModel'
const tagsOf = (text: string) => [
  ...new Set(
    text
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean),
  ),
]
const validTags = (text: string) =>
  tagsOf(text).length <= 12 && tagsOf(text).every((t) => t.length <= 40)
export function CollectionForm({
  org,
  onSaved,
  onCancel,
}: {
  org: string
  onSaved: (id: string) => void
  onCancel: () => void
}) {
  const [title, setTitle] = useState(''),
    [kind, setKind] = useState<Collection['kind'] | ''>(''),
    action = useLibraryAction()
  const clear = useLibraryDirty(Boolean(title || kind))
  return (
    <form
      className="library-form"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!title.trim() || !kind) return
        const r = await action.run(() =>
          planningRpc<string>('save_library_draft', {
            p_organization_id: org,
            p_title: title.trim(),
            p_kind: kind,
            p_description: '',
            p_tags: [],
          }),
        )
        if (r.ok) {
          clear()
          onSaved(r.data)
        }
      }}
    >
      <label>
        Title
        <input
          autoFocus
          required
          maxLength={160}
          value={title}
          disabled={action.busy}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <fieldset className="library-category-fieldset" disabled={action.busy}>
        <legend>Category</legend>
        <div className="library-category-options">
          {libraryCategories.map((c) => (
            <label
              key={c.id}
              className={
                'library-category-option' + (kind === c.id ? ' selected' : '')
              }
            >
              <input
                type="radio"
                name="category"
                value={c.id}
                checked={kind === c.id}
                onChange={() => setKind(c.id)}
                required
              />
              <span>
                <strong>{c.label}</strong>
                <small>{categoryHints[c.id]}</small>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <p className="library-muted">
        Next you'll add files, links and notes. Drafts save automatically. Only
        you and organisation admins can see your draft until it's published.
      </p>
      <SaveError error={action.error} />
      <DialogFooter>
        <button
          type="button"
          className="library-text"
          disabled={action.busy}
          data-modal-cancel
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          data-modal-primary
          type="submit"
          className="library-primary"
          disabled={action.busy || !title.trim() || !kind}
        >
          {action.busy ? 'Creating…' : 'Create collection'}
        </button>
      </DialogFooter>
    </form>
  )
}
export function SaveError({
  error,
  conflict,
  retry,
}: {
  error?: string
  conflict?: boolean
  retry?: () => void
}) {
  return error || conflict ? (
    <p role="alert" className="library-error">
      {conflict
        ? 'A newer version was saved elsewhere. Your edits are preserved. Close and reopen to load it.'
        : error}
      {!conflict && retry && (
        <>
          {' '}
          <button className="library-text" type="button" onClick={retry}>
            Retry save
          </button>
        </>
      )}
    </p>
  ) : null
}
export function CollectionSettings({
  org,
  collection,
  focus,
}: {
  org: string
  collection: Collection
  focus?: string
}) {
  const [value, setValue] = useState({
    title: collection.title,
    kind: collection.kind,
    description: collection.description,
    tags: (collection.tags ?? []).join(', '),
  })
  const save = useLibraryAutosave(
    value,
    Boolean(value.title.trim() && validTags(value.tags)),
    collection.edit_version,
    (v, version) =>
      planningRpc('save_library_draft', {
        p_organization_id: org,
        p_id: collection.id,
        p_expected_version: version,
        p_title: v.title.trim(),
        p_kind: v.kind,
        p_description: v.description,
        p_tags: tagsOf(v.tags),
      }),
  )
  const field = (key: keyof typeof value, text: string) =>
    setValue((v) => ({ ...v, [key]: text }))
  return (
    <div className="library-form">
      <label>
        Title
        <input
          autoFocus={focus === 'title'}
          maxLength={160}
          value={value.title}
          onChange={(e) => field('title', e.target.value)}
        />
      </label>
      <label>
        Category
        <select
          autoFocus={focus === 'kind'}
          value={value.kind}
          onChange={(e) => field('kind', e.target.value)}
        >
          {libraryCategories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Description
        <textarea
          aria-label="Description"
          autoFocus={focus === 'description'}
          maxLength={3000}
          value={value.description}
          onChange={(e) => field('description', e.target.value)}
        />
      </label>
      <label>
        Tags
        <input
          aria-label="Tags"
          maxLength={500}
          value={value.tags}
          onChange={(e) => field('tags', e.target.value)}
        />
      </label>
      <p className="library-muted">
        Comma-separated; up to 12 tags, 40 characters each.
      </p>
      <div className="library-suggested-tags" aria-label="Suggested tags">
        {collectionExamples[value.kind].tags.map((t) => (
          <button
            className="library-tag"
            type="button"
            key={t}
            disabled={
              tagsOf(value.tags).includes(t) || tagsOf(value.tags).length >= 12
            }
            onClick={() => field('tags', [...tagsOf(value.tags), t].join(', '))}
          >
            + {t}
          </button>
        ))}
      </div>
      {!value.title.trim() && (
        <p className="library-error">A title is required.</p>
      )}
      {!validTags(value.tags) && (
        <p className="library-error">Use up to 12 tags of 1–40 characters.</p>
      )}
      <p
        className={
          save.status === '✓ Saved' ? 'library-saved' : 'library-muted'
        }
        role="status"
      >
        {save.status}
      </p>
      <SaveError {...save} />
    </div>
  )
}
export function ItemForm({
  org,
  collection,
  item,
  intent,
  onSaved,
  editTags,
  replace = false,
}: {
  org: string
  collection: Collection
  item?: LibraryItem
  intent?: 'link' | 'note'
  onSaved: () => void
  editTags: () => void
  replace?: boolean
}) {
  return item ? (
    <ExistingItem
      key={item.id}
      org={org}
      collection={collection}
      item={item}
      editTags={editTags}
      replace={replace}
    />
  ) : (
    <NewItem
      org={org}
      collection={collection}
      intent={intent ?? 'note'}
      onSaved={onSaved}
    />
  )
}
function NewItem({
  org: _org,
  collection,
  intent,
  onSaved,
}: {
  org: string
  collection: Collection
  intent: 'link' | 'note'
  onSaved: () => void
}) {
  const [title, setTitle] = useState(''),
    [description, setDescription] = useState(''),
    [url, setUrl] = useState(''),
    action = useLibraryAction(),
    clear = useLibraryDirty(Boolean(title || description || url))
  return (
    <form
      className="library-form"
      onSubmit={async (e) => {
        e.preventDefault()
        const r = await action.run(() =>
          planningRpc('save_library_item', {
            p_collection_id: collection.id,
            p_title: title.trim(),
            p_description: description,
            p_url: url || null,
          }),
        )
        if (r.ok) {
          clear()
          onSaved()
        }
      }}
    >
      <label>
        Title
        <input
          autoFocus
          required
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          disabled={action.busy}
        />
      </label>
      <label>
        Notes
        <textarea
          aria-label="Notes"
          required={intent === 'note'}
          maxLength={5000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          disabled={action.busy}
        />
      </label>
      {intent === 'link' && (
        <label>
          Source link
          <input
            required
            type="url"
            pattern="https?://.+"
            maxLength={2000}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            disabled={action.busy}
          />
        </label>
      )}
      <SaveError error={action.error} />
      <DialogFooter><button
        type="submit"
        className="library-primary"
        disabled={action.busy || !title.trim()}
      >
        {action.busy ? 'Adding…' : intent === 'link' ? 'Add link' : 'Add note'}
      </button></DialogFooter>
    </form>
  )
}
function ExistingItem({
  org,
  collection,
  item,
  editTags,
  replace,
}: {
  org: string
  collection: Collection
  item: LibraryItem
  editTags: () => void
  replace: boolean
}) {
  const [value, setValue] = useState({
      title: item.title,
      description: item.description,
      url: item.url ?? '',
      file_id: item.file_id,
    }),
    upload = useLibraryAction(),
    fileInput = useRef<HTMLInputElement>(null)
  const validUrl = !value.url || /^https?:\/\/[^\s]+$/.test(value.url)
  const save = useLibraryAutosave(
    value,
    Boolean(value.title.trim() && validUrl),
    item.edit_version,
    (v, version) =>
      planningRpc('save_library_item', {
        p_collection_id: collection.id,
        p_id: item.id,
        p_expected_version: version,
        p_title: v.title.trim(),
        p_description: v.description,
        p_url: v.url || null,
        p_file_id: v.file_id,
      }),
  )
  const field = (key: 'title' | 'description' | 'url', text: string) =>
    setValue((v) => ({ ...v, [key]: text }))
  return (
    <div className="library-form">
      <label>
        Title
        <input
          autoFocus={!replace}
          maxLength={200}
          value={value.title}
          onChange={(e) => field('title', e.target.value)}
          disabled={upload.busy}
        />
      </label>
      <label>
        Notes
        <textarea
          aria-label="Notes"
          maxLength={5000}
          value={value.description}
          onChange={(e) => field('description', e.target.value)}
          disabled={upload.busy}
        />
      </label>
      <label>
        Source link
        <input
          type="url"
          maxLength={2000}
          value={value.url}
          onChange={(e) => field('url', e.target.value)}
          disabled={upload.busy}
        />
      </label>
      {!value.title.trim() && (
        <p className="library-error">A title is required.</p>
      )}
      {!validUrl && (
        <p className="library-error">
          Use a full http:// or https:// source link.
        </p>
      )}
      <div>
        <p className="library-field-label">Tags · collection</p>
        <div className="library-suggested-tags">
          {collection.tags?.map((t) => (
            <span className="library-tag" key={t}>
              {t}
            </span>
          ))}
        </div>
        <p className="library-muted">Tags organise the whole collection.</p>
        <button
          className="library-text"
          type="button"
          onClick={editTags}
          disabled={save.dirty || save.busy || upload.busy}
        >
          Edit collection tags
        </button>
      </div>
      <label>
        {item.file ? 'Replace file' : 'Attach a file'}
        <input
          autoFocus={replace}
          ref={fileInput}
          type="file"
          accept={planningFileAccept}
          disabled={save.dirty || save.busy || upload.busy}
          onChange={async (e) => {
            const file = e.target.files?.[0]
            if (!file) return
            const r = await upload.run(() => uploadLibrary(org, file))
            if (r.ok) setValue((v) => ({ ...v, file_id: r.data }))
            if (fileInput.current) fileInput.current.value = ''
          }}
        />
      </label>
      {value.file_id && (
        <button
          type="button"
          className="library-text"
          disabled={upload.busy}
          onClick={() => setValue((v) => ({ ...v, file_id: null }))}
        >
          Remove attachment
        </button>
      )}
      <p
        role="status"
        className={
          save.status === '✓ Saved' && !upload.busy
            ? 'library-saved'
            : 'library-muted'
        }
      >
        {upload.busy ? 'Uploading…' : save.status}
      </p>
      <SaveError {...save} />
      <SaveError error={upload.error} />
    </div>
  )
}
