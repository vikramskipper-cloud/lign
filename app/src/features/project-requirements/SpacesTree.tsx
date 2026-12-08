import { useRef, useState, type KeyboardEvent } from 'react'
import { Plus, ChevronRight, ChevronDown, MoreHorizontal } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogFooter,
  DialogHeader,
} from '@/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/ui/dropdown-menu'
import type { Area } from '@/features/areas/queries'
import type { SpaceRequirement } from './model'
import { orderedChildren } from './model'
import { supabase } from '@/lib/supabase'
import { useProject } from '@/shell/queries'
interface Props {
  projectId: string
  showArchived: boolean
  areas: Area[]
  selected: string
  select: (id: string) => void
  rows: SpaceRequirement[]
  canManage: boolean
  busy: boolean
  run: <T>(action: () => Promise<T>) => Promise<T | undefined>
  order: string[]
  setOrder: (ids: string[]) => void
  error?: string
}
export default function SpacesTree({
  projectId,
  showArchived,
  areas,
  selected,
  select,
  rows,
  canManage,
  busy,
  run,
  order,
  setOrder,
  error,
}: Props) {
  const project = useProject(projectId)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set()),
    [draft, setDraft] = useState<{
      id?: string
      parent: string | null
      name: string
    } | null>(null),
    [remove, setRemove] = useState<Area | null>(null),
    [moving, setMoving] = useState<Area | null>(null),
    [parent, setParent] = useState(''),
    [details, setDetails] = useState<Area | null>(null),
    [measurement, setMeasurement] = useState(''),
    [unit, setUnit] = useState('m²'),
    [dimensions, setDimensions] = useState(''),
    [notes, setNotes] = useState(''),
    nav = useRef<HTMLDivElement>(null)
  const active = areas.filter((a) => !a.archived)
  const toggle = (id: string) =>
    setCollapsed((previous) => {
      const next = new Set(previous)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  const add = (parent: string | null) => {
    setDraft({ parent, name: '' })
    if (parent)
      setCollapsed(
        (previous) => new Set([...previous].filter((id) => id !== parent)),
      )
  }
  const focus = (id: string) =>
    nav.current
      ?.querySelector<HTMLButtonElement>(`[data-space="${id}"]`)
      ?.focus()
  const keyboard = (e: KeyboardEvent<HTMLButtonElement>, id: string) => {
    const buttons = Array.from(
        nav.current?.querySelectorAll<HTMLButtonElement>('[data-space]') ?? [],
      ),
      index = buttons.findIndex((b) => b.dataset.space === id),
      area = active.find((a) => a.id === id),
      children = orderedChildren(active, id === 'project' ? null : id, order)
    if (
      [
        'ArrowUp',
        'ArrowDown',
        'Home',
        'End',
        'ArrowLeft',
        'ArrowRight',
      ].includes(e.key)
    )
      e.preventDefault()
    if (e.key === 'ArrowUp') buttons[Math.max(0, index - 1)]?.focus()
    if (e.key === 'ArrowDown')
      buttons[Math.min(buttons.length - 1, index + 1)]?.focus()
    if (e.key === 'Home') buttons[0]?.focus()
    if (e.key === 'End') buttons.at(-1)?.focus()
    if (e.key === 'ArrowRight' && children.length) {
      if (collapsed.has(id)) toggle(id)
      else focus(children[0].id)
    }
    if (e.key === 'ArrowLeft') {
      if (children.length && !collapsed.has(id)) toggle(id)
      else focus(area?.parent_area_id ?? 'project')
    }
  }
  const reorder = (from: string, to: string) => {
    const a = active.find((x) => x.id === from),
      b = active.find((x) => x.id === to)
    if (!a || !b || from === to) return
    if (a.parent_area_id !== b.parent_area_id) {
      void move(a, b.id)
      return
    }
    const ids = orderedChildren(active, a.parent_area_id, order).map(
        (a) => a.id,
      ),
      index = ids.indexOf(from)
    ids.splice(index, 1)
    ids.splice(ids.indexOf(to), 0, from)
    setOrder([...order.filter((id) => !ids.includes(id)), ...ids])
  }
  const submit = async () => {
    if (!draft?.name.trim()) return
    const existing = active.find((a) => a.id === draft.id)
    const id = await run(async () => {
      const r = await supabase.rpc('save_project_area', {
        p_project_id: projectId,
        p_area_id: draft.id ?? null,
        p_parent_id: draft.parent,
        p_name: draft.name.trim(),
        p_kind: existing?.kind ?? 'Space',
        p_description: existing?.description ?? '',
      })
      if (r.error) throw r.error
      return r.data as string
    })
    if (id) {
      setDraft(null)
      select(id)
      requestAnimationFrame(() => focus(id))
    }
  }
  const inline = () =>
    draft && (
      <form
        className="requirements-space-edit"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <label className="sr-only" htmlFor="inline-space-name">
          Space name
        </label>
        <input
          id="inline-space-name"
          autoFocus
          maxLength={160}
          value={draft.name}
          disabled={busy}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              setDraft(null)
            }
          }}
        />
        <div>
          <button disabled={busy || !draft.name.trim()}>Save</button>
          <button type="button" disabled={busy} onClick={() => setDraft(null)}>
            Cancel
          </button>
        </div>
      </form>
    )
  const branch = (parent: string | null, depth: number): React.ReactNode =>
    orderedChildren(active, parent, order).map((area) => {
      const children = active.some((a) => a.parent_area_id === area.id),
        count = rows.filter((r) => r.areas.some((a) => a.id === area.id)).length
      return (
        <div key={area.id}>
          <div
            className={
              'requirements-tree-row ' +
              (area.id === selected ? 'is-selected' : '')
            }
            style={{ paddingLeft: depth * 16 }}
            onDragOver={(e) => {
              if (canManage) e.preventDefault()
            }}
            onDrop={(e) => {
              e.preventDefault()
              reorder(e.dataTransfer.getData('text/space'), area.id)
            }}
          >
            {children ? (
              <button
                className="requirements-tree-toggle"
                aria-label={
                  (collapsed.has(area.id) ? 'Expand ' : 'Collapse ') + area.name
                }
                onClick={() => toggle(area.id)}
              >
                {collapsed.has(area.id) ? (
                  <ChevronRight size={14} />
                ) : (
                  <ChevronDown size={14} />
                )}
              </button>
            ) : (
              <span className="requirements-tree-spacer" />
            )}
            <button
              data-space={area.id}
              className="requirements-tree-name"
              aria-current={selected === area.id ? 'true' : undefined}
              aria-expanded={children ? !collapsed.has(area.id) : undefined}
              onKeyDown={(e) => keyboard(e, area.id)}
              onClick={() => select(area.id)}
              draggable={canManage}
              title={area.name}
              onDragStart={(e) => e.dataTransfer.setData('text/space', area.id)}
            >
              <span>{area.name}</span>
              {count > 0 && <small>{count}</small>}
            </button>
            {canManage && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    className="requirements-tree-more"
                    aria-label={'Actions for ' + area.name}
                  >
                    <MoreHorizontal size={16} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="lign-warm management-popover">
                  <DropdownMenuItem
                    onSelect={() =>
                      setDraft({
                        id: area.id,
                        parent: area.parent_area_id,
                        name: area.name,
                      })
                    }
                  >
                    Rename
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={area.depth >= 8}
                    onSelect={() => add(area.id)}
                  >
                    Add sub-space
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      setDetails(area)
                      setMeasurement(area.area_value?.toString() ?? '')
                      setUnit(area.area_unit ?? (project.data?.regional_defaults?.units === 'imperial' ? 'ft²' : 'm²'))
                      setDimensions(area.dimensions ?? '')
                      setNotes(area.description)
                    }}
                  >
                    Edit details
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      setMoving(area)
                      setParent(area.parent_area_id ?? '')
                    }}
                  >
                    Move
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setRemove(area)}>
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
          {draft?.id === area.id && inline()}
          {!collapsed.has(area.id) && branch(area.id, depth + 1)}
          {draft && !draft.id && draft.parent === area.id && inline()}
        </div>
      )
    })
  const removeSpace = async () => {
    if (!remove) return
    const target = remove
    const result = await run(async () => {
      const r = await supabase.rpc('delete_project_space', {
        p_area_id: target.id,
      })
      if (r.error) throw r.error
      return true
    })
    if (result) {
      setRemove(null)
      select(target.parent_area_id ?? 'project')
    }
  }
  const move = async (area: Area, parentId: string | null) => {
    const result = await run(async () => {
      const r = await supabase.rpc('move_project_space', {
        p_area_id: area.id,
        p_parent_id: parentId,
      })
      if (r.error) throw r.error
      return true
    })
    if (result) setMoving(null)
  }
  return (
    <aside className="requirements-spaces-card">
      <div className="requirements-spaces-header">
        <h2>SPACES</h2>
        {canManage && (
          <button
            aria-label="Add a space"
            disabled={busy}
            onClick={() => add(selected === 'project' ? null : selected)}
          >
            <Plus size={18} />
          </button>
        )}
      </div>
      <div ref={nav} role="navigation" aria-label="Spaces">
        <div
          className={
            'requirements-tree-row ' +
            (selected === 'project' ? 'is-selected' : '')
          }
        >
          <button
            className="requirements-tree-name requirements-tree-root"
            data-space="project"
            aria-current={selected === 'project' ? 'true' : undefined}
            onClick={() => select('project')}
            onKeyDown={(e) => keyboard(e, 'project')}
          >
            Whole project
            {rows.filter((r) => !r.areas.length).length > 0 && (
              <small>{rows.filter((r) => !r.areas.length).length}</small>
            )}
          </button>
        </div>
        {branch(null, 0)}
        {showArchived && areas.some((a) => a.archived) && (
          <div className="requirements-archived-spaces">
            <p className="requirements-muted">Deleted spaces</p>
            {areas
              .filter((a) => a.archived)
              .map((a) => (
                <button
                  key={a.id}
                  className="requirements-tree-name"
                  data-space={a.id}
                  aria-current={selected === a.id ? 'true' : undefined}
                  onClick={() => select(a.id)}
                >
                  {a.path}
                </button>
              ))}
          </div>
        )}
        {draft && !draft.id && !draft.parent && inline()}
      </div>
      {canManage && (
        <button
          className="requirements-add-space"
          disabled={busy}
          onClick={() => add(selected === 'project' ? null : selected)}
        >
          + Add space
        </button>
      )}
      <Dialog
        open={Boolean(remove)}
        onOpenChange={(open) => {
          if (!open && !busy) setRemove(null)
        }}
      >
        <DialogContent
          size="sm"
          confirm
          tone="danger"
          className="lign-warm requirements-dialog"
        >
          <DialogHeader>
            <DialogTitle>Delete {remove?.name}?</DialogTitle>
            <DialogDescription>
              Its child spaces and active and draft requirements will move to{' '}
              {active.find((a) => a.id === remove?.parent_area_id)?.name ??
                'Whole project'}
              . Saved agreement snapshots and retired records keep their history.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {error && (
              <p role="alert" className="requirements-error">
                {error}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <button data-modal-cancel onClick={() => setRemove(null)} disabled={busy}>
              Cancel
            </button>
            <button
              data-modal-primary
              className="requirements-primary"
              disabled={busy}
              onClick={() => void removeSpace()}
            >
              Delete space
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(moving)}
        onOpenChange={(open) => {
          if (!open) setMoving(null)
        }}
      >
        <DialogContent size="md" className="lign-warm requirements-dialog">
          <DialogHeader>
            <DialogTitle>Move {moving?.name}</DialogTitle>
            <DialogDescription>
              Choose the parent space. Its sub-spaces move with it.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <label htmlFor="move-space-parent">Parent space</label>
            <select
              id="move-space-parent"
              value={parent}
              onChange={(e) => setParent(e.target.value)}
              disabled={busy}
            >
              <option value="">Whole project</option>
              {active
                .filter(
                  (a) =>
                    a.id !== moving?.id &&
                    !a.path.startsWith((moving?.path ?? '') + ' / '),
                )
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.path}
                  </option>
                ))}
            </select>
            {error && (
              <p role="alert" className="requirements-error">
                {error}
              </p>
            )}
            <button
              className="requirements-primary"
              disabled={busy}
              onClick={() => moving && void move(moving, parent || null)}
            >
              Move space
            </button>
          </DialogBody>
          <DialogFooter>
            {[-1, 1].map((delta) => (
              <button
                data-modal-primary
                key={delta}
                disabled={busy}
                onClick={() => {
                  if (!moving) return
                  const siblings = orderedChildren(
                      active,
                      moving.parent_area_id,
                      order,
                    ),
                    i = siblings.findIndex((a) => a.id === moving.id),
                    to = siblings[i + delta]
                  if (to)
                    reorder(
                      delta < 0 ? moving.id : to.id,
                      delta < 0 ? to.id : moving.id,
                    )
                }}
              >
                Move {delta < 0 ? 'up' : 'down'}
              </button>
            ))}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(details)}
        onOpenChange={(open) => {
          if (!open && !busy) setDetails(null)
        }}
      >
        <DialogContent size="md" className="lign-warm requirements-dialog">
          <DialogHeader>
            <DialogTitle>{details?.name} details</DialogTitle>
            <DialogDescription>
              Optional measurements and notes for this space.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <label htmlFor="space-area-value">Area</label>
            <input
              id="space-area-value"
              type="number"
              min="0.0001"
              step="any"
              value={measurement}
              onChange={(e) => setMeasurement(e.target.value)}
              disabled={busy}
            />
            <label htmlFor="space-area-unit">Unit</label>
            <select
              id="space-area-unit"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              disabled={busy}
            >
              <option>m²</option>
              <option>ft²</option>
            </select>
            <label htmlFor="space-dimensions">Dimensions</label>
            <input
              id="space-dimensions"
              value={dimensions}
              maxLength={500}
              onChange={(e) => setDimensions(e.target.value)}
              disabled={busy}
            />
            <label htmlFor="space-notes">Notes</label>
            <textarea
              id="space-notes"
              value={notes}
              maxLength={2000}
              onChange={(e) => setNotes(e.target.value)}
              disabled={busy}
            />
            {error && (
              <p role="alert" className="requirements-error">
                {error}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <button
              data-modal-cancel
              disabled={busy}
              onClick={() => setDetails(null)}
            >
              Cancel
            </button>
            <button
              data-modal-primary
              className="requirements-primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const r = await supabase.rpc('save_project_space_details', {
                    p_area_id: details!.id,
                    p_area_value: measurement ? Number(measurement) : null,
                    p_area_unit: measurement ? unit : null,
                    p_dimensions: dimensions,
                    p_notes: notes,
                  })
                  if (r.error) throw r.error
                  setDetails(null)
                  return true
                })
              }
            >
              Save details
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  )
}
