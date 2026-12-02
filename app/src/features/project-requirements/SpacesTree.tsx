import { useRef, useState, type KeyboardEvent } from 'react'
import { Plus, ChevronRight, ChevronDown, MoreHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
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
interface Props {
  projectId: string
  areas: Area[]
  selected: string
  select: (id: string) => void
  rows: SpaceRequirement[]
  canManage: boolean
  canMoveRequirements: boolean
  busy: boolean
  run: <T>(action: () => Promise<T>) => Promise<T | undefined>
  order: string[]
  setOrder: (ids: string[]) => void
  error?: string
}
export default function SpacesTree({
  projectId,
  areas,
  selected,
  select,
  rows,
  canManage,
  canMoveRequirements,
  busy,
  run,
  order,
  setOrder,
  error,
}: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set()),
    [draft, setDraft] = useState<{
      id?: string
      parent: string | null
      name: string
    } | null>(null),
    [remove, setRemove] = useState<Area | null>(null),
    [moving, setMoving] = useState<Area | null>(null),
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
      toast.info(
        'Existing project rules keep each space under its original parent.',
      )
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
                  <DropdownMenuItem onSelect={() => setMoving(area)}>
                    Move
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={children}
                    title={children ? 'Delete child spaces first' : undefined}
                    onSelect={() => setRemove(area)}
                  >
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
      // Re-read current assignments before composing existing checked APIs. An
      // interrupted move leaves the space intact; each completed move is reported.
      const { listSpaceRequirements } = await import('./queries')
      const current = await listSpaceRequirements(projectId, 'all')
      const roots = current.filter(
        (r) =>
          !r.parent_requirement_id &&
          ['draft', 'active'].includes(r.status) &&
          r.areas.some((a) => a.id === target.id),
      )
      if (roots.length && !canMoveRequirements)
        throw new Error(
          'Requirement editing permission is needed to move this space’s requirements.',
        )
      let moved = 0
      try {
        for (const r of roots) {
          const ids = target.parent_area_id
            ? Array.from(
                new Set([
                  ...r.areas.filter((a) => a.id !== target.id).map((a) => a.id),
                  target.parent_area_id,
                ]),
              )
            : []
          const changed = await supabase.rpc('set_requirement_areas', {
            p_requirement_id: r.id,
            p_area_ids: ids,
          })
          if (changed.error) throw changed.error
          moved++
        }
        const archived = await supabase.rpc('archive_project_area', {
          p_area_id: target.id,
        })
        if (archived.error) throw archived.error
      } catch (error) {
        throw new Error(
          (moved
            ? `${moved} requirement${moved === 1 ? '' : 's'} moved. The space is still present. `
            : '') +
            ((error as { message?: string }).message ??
              'Could not delete the space.'),
        )
      }
      return true
    })
    if (result) {
      setRemove(null)
      select(target.parent_area_id ?? 'project')
    }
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
        <DialogContent className="lign-warm requirements-dialog">
          <DialogTitle>Delete {remove?.name}?</DialogTitle>
          <DialogDescription>
            Its active and draft requirements will move to{' '}
            {active.find((a) => a.id === remove?.parent_area_id)?.name ??
              'Whole project'}
            . Saved agreement snapshots and retired records keep their history.
          </DialogDescription>
          {error && (
            <p role="alert" className="requirements-error">
              {error}
            </p>
          )}
          <div className="requirements-dialog-actions">
            <button onClick={() => setRemove(null)} disabled={busy}>
              Cancel
            </button>
            <button
              className="requirements-primary"
              disabled={busy}
              onClick={() => void removeSpace()}
            >
              Delete space
            </button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(moving)}
        onOpenChange={(open) => {
          if (!open) setMoving(null)
        }}
      >
        <DialogContent className="lign-warm requirements-dialog">
          <DialogTitle>Move {moving?.name}</DialogTitle>
          <DialogDescription>
            Project rules keep spaces under their original parent. You can
            change their display order within that group; this order is saved
            for you.
          </DialogDescription>
          <div className="requirements-dialog-actions">
            {[-1, 1].map((delta) => (
              <button
                key={delta}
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
          </div>
        </DialogContent>
      </Dialog>
    </aside>
  )
}
