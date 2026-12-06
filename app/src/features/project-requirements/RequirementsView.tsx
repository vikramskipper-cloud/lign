import { useConfirm } from '@/ui/dialog'
import { useSpaceDesignCoverage } from '@/features/design-review/requirementChecks'
import { useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Plus, MoreHorizontal } from 'lucide-react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { useProjectPage } from '@/features/projects/projectPageContext'
import { useProjectAreas } from '@/features/areas/queries'
import { useCreateRequirement } from '@/features/requirements/mutations'
import { humanizeError } from '@/features/shared/errors'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/ui/dropdown-menu'
import { AccessDeniedPage } from '@/shell/AccessDenied'
import {
  useSpaceRequirements,
  useRequirementMetadata,
  useRefreshRequirements,
  useRequirementBaselines,
  baselineLabel,
} from './queries'
import {
  ownRequirements,
  inheritedSource,
  splitRequirementCheck,
  statusLabel,
  briefUrl,
  type SpaceRequirement,
} from './model'
import SpacesTree from './SpacesTree'
import RequirementDrawer from './RequirementDrawer'
import './requirements.css'
export function Component() {
  const { project } = useProjectPage()
  return <RequirementsView key={project.id} />
}
function RequirementsView() {
  const confirmAction = useConfirm()

  const { project, caps } = useProjectPage(),
    [params, setParams] = useSearchParams(),
    areaQuery = useProjectAreas(project.id),
    canView = Boolean(caps['requirement.view']),
    all = useSpaceRequirements(project.id, 'all', canView),
    metadata = useRequirementMetadata(project.id, all.data),
    baselines = useRequirementBaselines(project.id, canView),
    areas = areaQuery.data?.areas ?? []
  const selected =
      params.get('space') ??
      (params.get('area') === 'all' ? 'project' : params.get('area')) ??
      'project',
    space = areas.find(
      (a) =>
        a.id === selected && (!a.archived || params.get('show') === 'retired'),
    ),
    valid = selected === 'project' || Boolean(space),
    selectedRows = useSpaceRequirements(
      project.id,
      selected,
      canView && areaQuery.isSuccess && valid,
    )
  const coverage = useSpaceDesignCoverage(
    project.id,
    space?.id ?? null,
    canView && areaQuery.isSuccess && valid,
  )
  const filter = ['current', 'active', 'draft', 'retired'].includes(
      params.get('show') ?? '',
    )
      ? params.get('show')!
      : 'current',
    [text, setText] = useState(''),
    [error, setError] = useState(''),
    quickAdd = useRef<HTMLInputElement>(null),
    refresh = useRefreshRequirements(),
    create = useCreateRequirement(project.workspace_id, project.id)
  const order = areas.filter((a) => !a.archived).map((a) => a.id)
  const setOrder = (ids: string[]) => {
    void run(async () => {
      const r = await supabase.rpc('reorder_project_spaces', {
        p_project_id: project.id,
        p_area_ids: ids,
      })
      if (r.error) throw r.error
      return true
    })
  }
  const mutation = useMutation({
    mutationFn: async (action: () => Promise<unknown>) => {
      try {
        return await action()
      } finally {
        await refresh()
      }
    },
  })
  const run = async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    setError('')
    try {
      const result = await mutation.mutateAsync(action)
      return result as T
    } catch (e) {
      setError(humanizeError(e))
      return undefined
    }
  }
  const select = (id: string, requirementId?: string, panel?: string) => {
    setError('')
    const next = new URLSearchParams(params)
    panel ? next.set('panel', panel) : next.delete('panel')
    id === 'project' ? next.delete('space') : next.set('space', id)
    next.delete('area')
    requirementId
      ? next.set('requirement', requirementId)
      : next.delete('requirement')
    setParams(next, { replace: true })
  }
  const changeFilter = (value: string) => {
    const next = new URLSearchParams(params)
    next.set('show', value)
    next.delete('requirement')
    next.delete('panel')
    setParams(next, { replace: true })
  }
  const matches = (r: SpaceRequirement) =>
    filter === 'current'
      ? ['draft', 'active'].includes(r.status)
      : filter === 'retired'
        ? ['archived', 'superseded'].includes(r.status)
        : r.status === filter
  const visible = (selectedRows.data ?? []).filter(matches),
    own = ownRequirements(visible, selected),
    ownIds = new Set(own.map((r) => r.id)),
    inherited = visible.filter((r) => !ownIds.has(r.id)),
    opened = all.data?.find((r) => r.id === params.get('requirement')) ?? null
  const busy = mutation.isPending || create.isPending
  const close = () => {
    const next = new URLSearchParams(params)
    next.delete('requirement')
    next.delete('panel')
    setParams(next, { replace: true })
  }
  const retire = async (id: string) => {
    if (
      !(await confirmAction({ title: 'Retire this requirement?', description: "Its checks and history will remain available.", confirmLabel: "Retire requirement", tone: 'danger' }))
    )
      return
    const result = await run(async () => {
      const r = await supabase.rpc('archive_requirement', {
        p_requirement_id: id,
      })
      if (r.error) throw r.error
      return r.data
    })
    if (result) {
      toast.success('Requirement retired')
      close()
    }
  }
  const activate = async (row: SpaceRequirement) => {
    await run(async () => {
      const r = await supabase.rpc('edit_requirement', {
        p_requirement_id: row.id,
        p_status: 'active',
        p_priority: null,
      })
      if (r.error) throw r.error
      return r.data
    })
  }
  const add = async () => {
    if (!text.trim() || busy) return
    const entered = text
    try {
      await create.mutateAsync({
        workspaceId: project.workspace_id,
        projectId: project.id,
        title: text.trim(),
        areaIds: selected === 'project' ? [] : [selected],
        status: 'draft',
      })
      setText((current) => (current === entered ? '' : current))
      await refresh()
      quickAdd.current?.focus()
    } catch {
      quickAdd.current?.focus()
    }
  }
  if (!canView) return <AccessDeniedPage capability="requirement.view" />
  const rowView = (row: SpaceRequirement, inheritedRow = false) => {
    const source = inheritedRow ? inheritedSource(row, areas, selected) : null,
      meta = metadata.data?.[row.id],
      check = meta ? splitRequirementCheck(meta.description).check : null,
      designCoverage = coverage.data?.requirements[row.id]
    return (
      <article
        className={
          'space-requirement-row ' + (inheritedRow ? 'is-inherited' : '')
        }
        key={row.id}
      >
        <span
          className={
            'requirement-status status-' + statusLabel(row.status).toLowerCase()
          }
        >
          {statusLabel(row.status)}
        </span>
        <button
          id={'requirement-row-' + row.id}
          className="space-requirement-content"
          onClick={() => select(source?.id ?? selected, row.id)}
        >
          <span>{row.title}</span>
          <small>
            {meta ? (
              check ? (
                'Check: ' + check
              ) : (
                <span className="requirements-link">Add a check</span>
              )
            ) : (
              'Check unavailable'
            )}
          </small>
          {!inheritedRow && (
            <small className="requirement-baseline-label">
              {baselines.isLoading
                ? 'Checking brief agreement…'
                : baselines.isError
                  ? 'Agreement record unavailable'
                  : baselineLabel(
                      baselines.data?.find((b) => b.requirementId === row.id),
                    )}
            </small>
          )}
          {row.status === 'active' && coverage.data && (
            <small>
              {designCoverage
                ? `${designCoverage.verified} of ${designCoverage.designs} drawing revisions verified`
                : 'No linked drawings'}
            </small>
          )}
          {source && <small>From {source.name}</small>}
        </button>
        {!inheritedRow &&
          (caps['requirement.edit'] || caps['requirement.archive']) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  className="requirement-more"
                  aria-label={'Actions for ' + row.title}
                >
                  <MoreHorizontal size={18} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="lign-warm management-popover">
                <DropdownMenuItem onSelect={() => select(selected, row.id)}>
                  Edit
                </DropdownMenuItem>
                {caps['requirement.edit'] && row.status === 'draft' && (
                  <DropdownMenuItem
                    disabled={busy}
                    onSelect={() => void activate(row)}
                  >
                    Mark active
                  </DropdownMenuItem>
                )}
                {caps['requirement.archive'] &&
                  ['active', 'draft'].includes(row.status) && (
                    <DropdownMenuItem
                      disabled={busy}
                      onSelect={() => void retire(row.id)}
                    >
                      Retire
                    </DropdownMenuItem>
                  )}
                <DropdownMenuItem
                  disabled={
                    Boolean(row.parent_requirement_id) ||
                    !['draft', 'active'].includes(row.status)
                  }
                  onSelect={() => select(selected, row.id, 'space')}
                >
                  Move to space
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => select(selected, row.id, 'designs')}
                >
                  Applies to designs…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
      </article>
    )
  }
  return (
    <div className="requirements-page">
      {areaQuery.isLoading || all.isLoading ? (
        <p role="status">Loading requirements and spaces…</p>
      ) : areaQuery.isError || all.isError ? (
        <p role="alert" className="requirements-error">
          Could not load requirements.{' '}
          <button
            onClick={() => {
              void all.refetch()
              void areaQuery.refetch()
            }}
          >
            Retry
          </button>
        </p>
      ) : (
        <>
          <SpacesTree
            projectId={project.id}
            areas={areas}
            showArchived={filter === 'retired'}
            selected={selected}
            select={select}
            rows={(all.data ?? []).filter(matches)}
            canManage={Boolean(areaQuery.data?.canManage)}
            busy={busy}
            run={run}
            order={order}
            setOrder={setOrder}
            error={error}
          />
          <main className="requirements-main">
            <header className="requirements-space-header">
              <div>
                <p className="requirements-path">
                  {selected === 'project'
                    ? 'Applies everywhere'
                    : [
                        'Whole project',
                        ...(space?.path.split(' / ').slice(0, -1) ?? []),
                      ].join(' / ')}
                </p>
                <h2>
                  {selected === 'project'
                    ? 'Whole project'
                    : (space?.name ?? 'Space unavailable')}
                </h2>
              </div>
              <label>
                Show
                <select
                  aria-label="Show requirements"
                  value={filter}
                  onChange={(e) => changeFilter(e.target.value)}
                >
                  <option value="current">Active & draft</option>
                  <option value="active">Active</option>
                  <option value="draft">Draft</option>
                  <option value="retired">Retired</option>
                </select>
              </label>
            </header>
            {space &&
              (space.area_value != null ||
                space.dimensions ||
                space.description) && (
                <div className="requirements-space-summary">
                  {space.area_value != null && (
                    <span>
                      {space.area_value} {space.area_unit}
                    </span>
                  )}
                  {space.dimensions && <span>{space.dimensions}</span>}
                  {space.description && <p>{space.description}</p>}
                </div>
              )}
            {coverage.data && (
              <details className="requirements-list-card px-4 py-3">
                <summary className="cursor-pointer text-sm font-medium">
                  Drawings in {space?.name ?? 'this project'} ·{' '}
                  {coverage.data.designs.length}
                </summary>
                <p className="requirements-muted mt-2">
                  {coverage.data.summary.linked} of{' '}
                  {coverage.data.summary.total} active requirements linked to
                  drawings
                  {' · '}
                  {coverage.data.summary.verified} verified on the latest
                  revisions
                </p>
                {coverage.data.designs.length ? (
                  <ul className="mt-2 space-y-1">
                    {coverage.data.designs.map((asset) => (
                      <li key={asset.id}>
                        <Link
                          className="requirements-link inline-flex min-h-10 items-center"
                          to={`/workspace/${project.workspace_id}/project/${project.id}/asset/${asset.id}${asset.versionId ? `/v/${asset.versionId}` : ''}?tab=requirements`}
                        >
                          {asset.name}
                          {asset.sequence ? ` · V${asset.sequence}` : ''}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="requirements-muted mt-2">
                    No drawings assigned here yet.
                  </p>
                )}
              </details>
            )}
            {coverage.isError && (
              <p role="alert" className="requirements-error">
                Could not load drawing coverage.{' '}
                <button onClick={() => void coverage.refetch()}>Retry</button>
              </p>
            )}
            {error && (
              <p role="alert" className="requirements-error">
                {error}
              </p>
            )}
            {metadata.isError && (
              <p role="alert" className="requirements-error">
                Could not load requirement checks.{' '}
                <button onClick={() => void metadata.refetch()}>Retry</button>
              </p>
            )}
            {!valid ? (
              <p className="requirements-list-card">
                That space is no longer available.{' '}
                <button
                  className="requirements-link"
                  onClick={() => select('project')}
                >
                  Open Whole project
                </button>
              </p>
            ) : (
              <section
                className="requirements-list-card"
                aria-label="Space requirements"
              >
                {caps['requirement.create'] && filter !== 'retired' && (
                  <form
                    className="requirements-quick-add"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void add()
                    }}
                  >
                    <Plus size={18} aria-hidden="true" />
                    <label className="sr-only" htmlFor="quick-requirement">
                      Add a requirement to {space?.name ?? 'Whole project'}
                    </label>
                    <input
                      ref={quickAdd}
                      id="quick-requirement"
                      value={text}
                      maxLength={500}
                      disabled={busy}
                      placeholder={
                        'Add a requirement to ' +
                        (space?.name ?? 'Whole project') +
                        '…'
                      }
                      onChange={(e) => setText(e.target.value)}
                    />
                    {create.isPending && <span role="status">Adding…</span>}
                  </form>
                )}
                {selectedRows.isLoading ? (
                  <p className="requirements-empty" role="status">
                    Loading this space…
                  </p>
                ) : selectedRows.isError ? (
                  <p className="requirements-empty" role="alert">
                    Could not load this space.{' '}
                    <button onClick={() => void selectedRows.refetch()}>
                      Retry
                    </button>
                  </p>
                ) : (
                  <>
                    {own.map((row) => rowView(row))}
                    {!own.length && (
                      <p className="requirements-empty">
                        {selected === 'project' && !all.data?.length ? (
                          <>
                            No requirements yet. Add one above, or turn answers
                            in the{' '}
                            <Link
                              className="requirements-link"
                              to={briefUrl(project.id)}
                            >
                              Brief
                            </Link>{' '}
                            into requirements.
                          </>
                        ) : (
                          <>
                            No requirements just for{' '}
                            {space?.name ?? 'Whole project'} yet.
                          </>
                        )}
                      </p>
                    )}
                    {inherited.length > 0 && (
                      <>
                        <div className="requirements-inherited-divider">
                          ALSO APPLIES HERE
                        </div>
                        {inherited.map((row) => rowView(row, true))}
                      </>
                    )}
                  </>
                )}
              </section>
            )}
          </main>
        </>
      )}
      <RequirementDrawer
        row={opened}
        projectId={project.id}
        workspaceId={project.workspace_id}
        areas={areas}
        caps={caps}
        close={close}
        run={run}
        busy={busy}
        retire={retire}
        actionError={error}
        initialSection={params.get('panel') ?? undefined}
      />
    </div>
  )
}
