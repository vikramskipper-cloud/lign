import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  BookOpen,
  FileImage,
  Layers,
  LayoutTemplate,
  Palette,
  Package,
  Search,
} from 'lucide-react'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { Link } from 'react-router'
import { FilterChips, FilterMenu } from '@/ui/FilterMenu'
import { PageSummary } from '@/ui/PageSummary'
import { type PlanningFile } from '@/features/planning/queries'
import { useLibraryCatalog, type Collection, type LibraryView } from './queries'

import {
  libraryCategories,
  libraryCategory,
  libraryCategoryLabel,
  categoryTints,
  isMyDraft,
} from './libraryModel'
const categoryIcons = {
  inspiration: Palette,
  materials_products: Package,
  details_solutions: FileImage,
  templates_guides: LayoutTemplate,
}
export const libraryKinds = [
  { id: 'all', label: 'All categories', icon: Layers, description: '' },
  ...libraryCategories.map((c) => ({ ...c, icon: categoryIcons[c.id] })),
]
export const kindLabel = libraryCategoryLabel
export function LibraryCover({
  file,
  kind,
}: {
  file: PlanningFile | null
  kind: string
}) {
  const { user } = useSession(),
    url = useQuery({
      queryKey: [
        'planning-image',
        user?.id,
        file?.bucket ?? 'organization-library',
        file?.path,
      ],
      enabled: Boolean(user && file),
      staleTime: 45000,
      refetchInterval: 50000,
      queryFn: async () => {
        const result = await supabase.storage
          .from(file?.bucket ?? 'organization-library')
          .createSignedUrl(file!.path, 60)
        if (result.error) throw result.error
        return result.data.signedUrl
      },
    })
  const Icon =
    libraryKinds.find((k) => k.id === libraryCategory(kind))?.icon ?? BookOpen
  return (
    <div
      className="library-cover"
      style={{ background: categoryTints[libraryCategory(kind)] }}
    >
      {url.data ? (
        <img
          src={url.data}
          alt=""
          loading="lazy"
          className="h-full w-full object-cover"
        />
      ) : (
        <Icon aria-hidden="true" size={36} className="text-[var(--muted)]" />
      )}
    </div>
  )
}
export function LibraryCatalog({
  org,
  collections,
  admin,
  view,
  setView,
  onNew,
  params,
  onFilters,
}: {
  org: string
  collections: Collection[]
  admin: boolean
  view: LibraryView
  setView: (v: LibraryView) => void
  onNew: () => void
  params: URLSearchParams
  onFilters: (q: string, kind: string, tag: string) => void
}) {
  const { user } = useSession(),
    [offset, setOffset] = useState(0)
  const search = params.get('q') ?? '',
    kind = params.get('kind') ?? 'all',
    tag = params.get('tag') ?? ''
  const [debounced, setDebounced] = useState(search)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 250)
    return () => clearTimeout(timer)
  }, [search])
  useEffect(() => setOffset(0), [search, kind, tag, view])
  const query = useLibraryCatalog(org, {
    view,
    search: debounced,
    kind,
    tag,
    stage: 'all',
    offset,
  })
  const reviewCount = admin ? collections.filter((c) => c.canReview).length : 0
  const views: { id: LibraryView; label: string; count: number }[] = [
    {
      id: 'published',
      label: 'Published',
      count: collections.filter((c) => c.published).length,
    },
    {
      id: 'contributions',
      label: 'My drafts',
      count: collections.filter((c) => isMyDraft(c, user?.id)).length,
    },
    ...(admin
      ? [
          {
            id: 'review' as const,
            label: 'To review',
            count: reviewCount,
          },
        ]
      : []),
  ]
  const filtered = Boolean(search || kind !== 'all' || tag),
    clear = () => onFilters('', 'all', '')
  const clearMenu = () => onFilters(search, 'all', '')
  const chips = [
    ...(kind !== 'all' ? [{ label: 'Category: ' + (libraryKinds.find(({ id }) => id === kind)?.label ?? kind), remove: () => onFilters(search, 'all', tag) }] : []),
    ...(tag ? [{ label: 'Tag: ' + tag, remove: () => onFilters(search, kind, '') }] : []),
  ]
  const empty =
    view === 'published'
      ? [
          'Nothing published yet',
          'Create a collection and submit it for review to share it with every workspace.',
        ]
      : view === 'review'
        ? [
            'Nothing to review',
            'Collections submitted for approval appear here.',
          ]
        : [
            'No drafts',
            'Collections you start appear here until they are submitted.',
          ]
  return (
    <>
      <header className="library-heading">
        <div>
          <h1>Library</h1>
          <PageSummary parts={[
            collections.length > 0 ? `${collections.length} ${collections.length === 1 ? 'collection' : 'collections'}` : null,
            reviewCount > 0 ? `${reviewCount} to review` : null,
          ]} />
        </div>
        <button className="library-primary" onClick={onNew}>
          + New collection
        </button>
      </header>
      <div className="library-toolbar">
        <div className="library-tabs" role="tablist" aria-label="Library views">
          {views.map((v, i) => (
            <button
              key={v.id}
              role="tab"
              aria-selected={view === v.id}
              tabIndex={view === v.id ? 0 : -1}
              onClick={() => setView(v.id)}
              onKeyDown={(e) => {
                const next =
                  e.key === 'ArrowRight'
                    ? (i + 1) % views.length
                    : e.key === 'ArrowLeft'
                      ? (i + views.length - 1) % views.length
                      : e.key === 'Home'
                        ? 0
                        : e.key === 'End'
                          ? views.length - 1
                          : -1
                if (next < 0) return
                e.preventDefault()
                setView(views[next].id)
                ;(
                  e.currentTarget.parentElement?.children[next] as HTMLElement
                )?.focus()
              }}
            >
              {v.label} <span>{v.count}</span>
            </button>
          ))}
        </div>
        <FilterChips chips={chips} />
        <div className="library-search-controls">
          <label className="library-search">
            <Search size={16} aria-hidden="true" />
            <input
              aria-label="Search collections, files, tags"
              placeholder="Search collections, files, tags"
              type="search"
              maxLength={160}
              value={search}
              onChange={(e) => onFilters(e.target.value, kind, tag)}
            />
          </label>
          <FilterMenu chips={chips} clear={clearMenu} sections={[
            { label: 'Category', value: kind, onChange: (value) => onFilters(search, value, tag),
              options: libraryKinds.map(({ id, label, icon: Icon }) => ({ value: id, label, icon: <Icon size={15} /> })) },
          ]} />
        </div>
      </div>
      {query.isLoading || search.trim() !== debounced ? (
        <p role="status">Finding collections…</p>
      ) : query.isError ? (
        <p role="alert">
          Could not load the library.{' '}
          <button className="library-text" onClick={() => void query.refetch()}>
            Retry
          </button>
        </p>
      ) : !query.data?.total ? (
        <section className="library-empty">
          <h2>{filtered ? 'No matching collections' : empty[0]}</h2>
          <p>{filtered ? 'Try a different search or category.' : empty[1]}</p>
          {filtered ? (
            <button className="library-text" onClick={clear}>
              Clear filters
            </button>
          ) : view === 'published' ? (
            <button className="library-primary" onClick={onNew}>
              New collection
            </button>
          ) : null}
        </section>
      ) : (
        <div className="library-grid">
          {query.data.collections.map((c) => {
            const to = new URLSearchParams(params)
            to.set('org', org)
            to.set('collection', c.id)
            to.set('mode', view === 'published' ? 'published' : 'working')
            to.delete('setup')
            to.delete('item')
            return (
              <article className="library-card" key={c.id}>
                <Link
                  className="library-card-link"
                  to={'/library?' + to.toString()}
                  aria-label={'Open ' + c.title}
                >
                  <div className="library-cover-wrap">
                    <LibraryCover file={c.cover} kind={c.kind} />
                    {view !== 'published' && (
                      <span
                        className={
                          'library-cover-pill' +
                          (c.status === 'changes_requested' ? ' changes' : '')
                        }
                      >
                        {c.status === 'changes_requested'
                          ? 'Changes requested'
                          : c.status === 'in_review'
                            ? 'In review'
                            : 'Draft'}
                      </span>
                    )}
                  </div>
                  <div className="library-card-body">
                    <h2>{c.title}</h2>
                    <p>
                      {kindLabel(c.kind)} · {c.itemCount} items
                    </p>
                  </div>
                </Link>
                {!!c.tags?.length && (
                  <div className="library-card-tags">
                    {c.tags.slice(0, 3).map((t) => (
                      <button
                        className="library-tag"
                        key={t}
                        onClick={() => onFilters(search, kind, t)}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}
      {(offset > 0 || (query.data?.total ?? 0) > 24) && (
        <div className="library-pagination">
          <button
            className="library-secondary"
            disabled={!offset}
            onClick={() => setOffset(Math.max(0, offset - 24))}
          >
            Previous
          </button>
          <span>
            {offset + 1}–{Math.min(offset + 24, query.data?.total ?? 0)} of{' '}
            {query.data?.total}
          </span>
          <button
            className="library-secondary"
            disabled={offset + 24 >= (query.data?.total ?? 0)}
            onClick={() => setOffset(offset + 24)}
          >
            Next
          </button>
        </div>
      )}
    </>
  )
}
