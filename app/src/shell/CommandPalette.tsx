import { useDeferredValue, useEffect, useId, useRef, useState, type RefObject } from 'react'
import { useNavigate } from 'react-router'
import { FolderOpen, LayoutGrid, Library, Search, Users } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/ui/dialog'
import { usePortfolioProjects } from '@/features/projects/portfolio'
import { useCrmList } from '@/features/crm/queries'
import { usePeopleDirectory } from '@/features/access/peopleQueries'
import { useLibrary } from '@/features/library/queries'
import { sharedProjectPath, type SharedProject } from '@/features/shared-projects/queries'
import type { WorkspaceRow } from './queries'

type Group = 'Pages' | 'Projects' | 'People' | 'Library collections' | 'Enquiries' | 'Clients'
type Result = { group: Group; label: string; to: string; detail?: string }
const groups: Group[] = ['Pages', 'Projects', 'People', 'Library collections', 'Enquiries', 'Clients']
const icons = { Pages: LayoutGrid, Projects: FolderOpen, People: Users, 'Library collections': Library, Enquiries: LayoutGrid, Clients: Users }
const recent = new Map<string, Result[]>()

export default function CommandPalette({ entries, canCrm, org, workspaces, shared, userId, activePath, close, returnFocus }: {
  entries: { key: string; label: string; to: string }[]
  canCrm: boolean
  org?: string
  workspaces: WorkspaceRow[]
  shared: SharedProject[]
  userId?: string
  activePath: string
  close: () => void
  returnFocus: RefObject<HTMLElement>
}) {
  const [input, setInput] = useState('')
  const [selected, select] = useState(0)
  const settled = useDeferredValue(input.trim())
  const filter = settled.toLowerCase()
  const navigate = useNavigate()
  const uid = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const activeRef = useRef<HTMLDivElement>(null)
  const scope = (userId ?? '') + ':' + (org ?? 'shared')

  const projects = usePortfolioProjects(org, '', 'all', settled, 1)
  const people = usePeopleDirectory(org ?? '', workspaces, Boolean(filter))
  const library = useLibrary(filter ? org ?? '' : '')
  const crmFilters = { workspace: '', search: settled, status: '', assignee: '', due: null, page: 0, enabled: canCrm && Boolean(filter) }
  const enquiries = useCrmList(org ?? '', 'enquiries', crmFilters)
  const clients = useCrmList(org ?? '', 'clients', crmFilters)
  const crmRows: Result[] = canCrm ? [
    ...(enquiries.data?.rows ?? []).slice(0, 6).map((row): Result => ({
      group: 'Enquiries', label: 'title' in row ? row.title : row.name, to: `/crm/enquiries/${row.id}?org=${org}`,
    })),
    ...(clients.data?.rows ?? []).slice(0, 6).map((row): Result => ({
      group: 'Clients', label: row.name, to: `/crm/clients/${row.id}?org=${org}`,
    })),
  ] : []
  const matches = (text: string) => text.toLowerCase().includes(filter)
  const pages: Result[] = entries.filter((page) => matches(page.label)).map((page) => ({ group: 'Pages', label: page.label, to: page.to }))
  const studioProjects: Result[] = (projects.data?.rows ?? []).map((project) => ({
    group: 'Projects', label: project.name, detail: project.workspace_name,
    to: `/workspace/${project.workspace_id}/project/${project.id}/overview`,
  }))
  const externalProjects: Result[] = shared.filter((project) => (!org || project.organization_id === org) &&
    matches(project.project_name + ' ' + project.workspace_name)).map((project) => ({
    group: 'Projects', label: project.project_name, detail: project.organization_name,
    to: sharedProjectPath(project),
  }))
  const projectRows = [...new Map([...studioProjects, ...externalProjects].map((project) => [project.to, project])).values()].slice(0, 8)
  const personRows: Result[] = (people.data?.people ?? []).filter((person) => (person.orgMemberId || person.workspaces.length) && matches(person.name + ' ' + person.email)).slice(0, 6).map((person) => ({
    group: 'People', label: person.name, detail: person.email,
    to: '/people?' + new URLSearchParams({ org: org ?? '', tab: 'team', q: person.email || person.name, person: person.id }),
  }))
  const libraryRows: Result[] = (library.data?.collections ?? [])
    .filter((collection) => matches([collection.title, collection.published?.title, ...(collection.tags ?? [])].join(' ')))
    .slice(0, 6).map((collection) => ({
      group: 'Library collections', label: collection.published?.title ?? collection.title,
      detail: collection.published ? 'Published collection' : 'Draft collection',
      to: '/library?' + new URLSearchParams({ org: org ?? '', collection: collection.id }),
    }))

  const isPending = input.trim() !== settled || (org && Boolean(filter) && (projects.isPending || people.isPending || library.isPending))
  const recentRows = [...(recent.get(scope) ?? []), ...projectRows, ...pages].filter((result) => result.to !== activePath && (canCrm || !result.to.startsWith('/crm')))
  const results = filter ? [...pages, ...projectRows, ...personRows, ...libraryRows, ...crmRows]
    : [...new Map(recentRows.map((row) => [row.to, row])).values()].slice(0, 8)
  const sections = filter ? groups : ['Recent'] as const
  const active = Math.min(selected, results.length - 1)
  const open = (result: Result) => {
    recent.set(scope, [result, ...(recent.get(scope) ?? []).filter((item) => item.to !== result.to)].slice(0, 8))
    close()
    navigate(result.to)
  }

  useEffect(() => { activeRef.current?.scrollIntoView({ block: 'nearest' }) }, [active])
  return <Dialog open onOpenChange={(shown) => { if (!shown) close() }}>
    <DialogContent className="lign-warm shell-command" overlayClassName="shell-command-overlay" size="lg" hideClose dirty={false} initialFocusRef={inputRef}
      onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus.current?.focus({ preventScroll: true }) }}>
      <DialogTitle className="sr-only">Search LIGN</DialogTitle>
      <div className="shell-command-input">
        <Search size={19} aria-hidden="true" />
        <input ref={inputRef} type="search" value={input} autoComplete="off" placeholder="Search…"
          role="combobox" aria-label="Search LIGN" aria-expanded="true" aria-autocomplete="list" aria-controls={uid}
          aria-activedescendant={active >= 0 ? uid + '-' + active : undefined}
          onChange={(event) => { setInput(event.target.value); select(0) }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || !results.length) return
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              select((active + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
            } else if (event.key === 'Enter' && active >= 0) {
              event.preventDefault()
              open(results[active])
            }
          }} />
        <button type="button" onClick={close} aria-label="Close search"><kbd>Esc</kbd></button>
      </div>
      <div className="shell-command-results" id={uid} role="listbox" aria-label="Search results" aria-busy={Boolean(isPending)}>
        {sections.map((group) => {
          const items = group === 'Recent' ? results : results.filter((result) => result.group === group)
          return items.length > 0 && <div role="group" aria-label={group} key={group}>
            <div className="shell-menu-label" aria-hidden="true">{group}</div>
            {items.map((item) => {
              const index = results.indexOf(item)
              const Icon = icons[item.group]
              return <div className="shell-command-result" role="option" id={uid + '-' + index} key={item.to}
                ref={index === active ? activeRef : undefined} aria-selected={index === active}
                onPointerMove={() => select(index)} onMouseDown={(event) => event.preventDefault()} onClick={() => open(item)}>
                <Icon size={17} aria-hidden="true" /><span>{item.label}</span>{item.detail && <small>{item.detail}</small>}
              </div>
            })}
          </div>
        })}
        {!results.length && <p className="shell-menu-empty" role="status">{isPending ? 'Searching…'
          : projects.isError || people.isError || library.isError ? 'Some results couldn’t load.' : 'No matches'}</p>}
      </div>
    </DialogContent>
  </Dialog>
}
