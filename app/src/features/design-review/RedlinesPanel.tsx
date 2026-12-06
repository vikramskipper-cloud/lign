import { useId, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { type AnnotationRow } from '@/features/annotations/queries'
import { computeNumbering } from '@/features/annotations/numbering'
import type { CommentRow } from '@/features/comments/queries'
import type { VersionFileRow } from '@/features/files/queries'
import { humanizeError } from '@/features/shared/errors'
import { supabase } from '@/lib/supabase'
import { Button } from '@/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from '@/ui/dialog'
import { isRenderablePosition } from './model'
import {
  redlineAssignmentText,
  useRedlineFixes,
  type RedlineFix,
  type RedlinePerson,
} from './redlineFixes'

interface RedlinesProps {
  versionId: string
  files: VersionFileRow[]
  annotations: AnnotationRow[]
  comments: CommentRow[]
  isLoading: boolean
  isError: boolean
  isInternal: boolean
  onOpenDiscussion?: (annotationId: string) => void
}

interface Redline {
  mark: AnnotationRow
  number: number
  note: CommentRow | undefined
  open: boolean
  fix: RedlineFix | undefined
}

function numberOfPage(redline: Redline) {
  return redline.mark.page_number ?? 0
}

export function RedlinesPanel({
  versionId,
  files,
  annotations,
  comments,
  isLoading,
  isError,
  isInternal,
  onOpenDiscussion,
}: RedlinesProps) {
  const [filter, setFilter] = useState('open')
  const [params, setParams] = useSearchParams()
  const assignments = useRedlineFixes(versionId, isInternal)
  const fixes = new Map(
    assignments.data?.fixes.map((fix) => [fix.annotationId, fix]),
  )
  const people = assignments.data?.people ?? []
  const numbering = computeNumbering(annotations)
  const roots = new Map<string, CommentRow[]>()
  for (const comment of comments) {
    if (
      !comment.target_annotation_id ||
      comment.parent_comment_id ||
      comment.deleted_at
    )
      continue
    const list = roots.get(comment.target_annotation_id) ?? []
    list.push(comment)
    roots.set(comment.target_annotation_id, list)
  }

  const byFile = new Map<string, Redline[]>()
  let total = 0
  let openCount = 0
  for (const mark of annotations) {
    if (
      !mark.version_file_id ||
      mark.status === 'archived' ||
      !['point', 'region', 'page_point', 'page_region'].includes(
        mark.anchor_kind,
      ) ||
      !isRenderablePosition(mark.position, mark.anchor_kind.endsWith('region'))
    )
      continue

    const threads = roots.get(mark.id) ?? []
    const openThread = threads.find((comment) => !comment.resolved_at)
    const open =
      mark.status === 'active' &&
      !mark.resolved_at &&
      (!threads.length || Boolean(openThread))
    const fix = fixes.get(mark.id)
    total++
    if (open) openCount++
    if (filter !== 'all' && (!open || (filter === 'assigned' && !fix))) continue
    const rows = byFile.get(mark.version_file_id) ?? []
    rows.push({
      mark,
      number: numbering.numberFor(mark.id)!,
      note: openThread ?? threads[0],
      open,
      fix,
    })
    byFile.set(mark.version_file_id, rows)
  }

  function locate(id: string) {
    const next = new URLSearchParams(params)
    next.set('tab', 'redlines')
    next.set('annotation', id)
    setParams(next, { replace: true })
    window.dispatchEvent(
      new CustomEvent('lign:focus-design-mark', { detail: id }),
    )
  }

  return (
    <section
      aria-label="Redlines on this revision"
      className="space-y-3 p-3 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">
          Redlines{total > 0 ? ` · ${openCount} open` : ''}
        </h2>
        <label className="flex items-center gap-2">
          <span className="sr-only">Show redlines</span>
          <select
            className="auth-field min-h-10"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          >
            <option value="open">Open</option>
            {assignments.data && (
              <option value="assigned">Assigned and open</option>
            )}
            <option value="all">All</option>
          </select>
        </label>
      </div>
      {isLoading && <p role="status">Loading redlines…</p>}
      {isError && <p role="alert">Could not load redlines.</p>}
      {assignments.isError && (
        <p role="alert">
          Could not load assignments.{' '}
          <button
            className="auth-link"
            onClick={() => void assignments.refetch()}
          >
            Retry
          </button>
        </p>
      )}
      {!isLoading && !isError && byFile.size === 0 && (
        <p className="text-[#5e5950]">
          {total === 0
            ? 'No redlines on this revision yet.'
            : filter === 'assigned'
              ? 'No assigned redlines are open.'
              : 'No open redlines.'}
        </p>
      )}
      {!isError &&
        files.map((file) => {
          const rows = byFile.get(file.id)
          if (!rows) return null
          const pages = new Map<number, Redline[]>()
          for (const row of rows) {
            const page = numberOfPage(row)
            const marks = pages.get(page) ?? []
            marks.push(row)
            pages.set(page, marks)
          }
          return (
            <section key={file.id} className="space-y-1">
              <h3 className="break-words rounded bg-[#f3efe8] px-2 py-2 text-xs font-semibold text-[#5e5950]">
                {file.display_name || 'Drawing file'}
              </h3>
              {[...pages]
                .sort(([first], [second]) => first - second)
                .map(([page, marks]) => (
                  <div key={page}>
                    {page > 0 && (
                      <h4 className="mt-2 px-2 text-xs font-medium text-[#5e5950]">
                        Page {page}
                      </h4>
                    )}
                    <ul className="divide-y divide-[#efeae2]">
                      {marks.map((redline) => (
                        <li
                          key={redline.mark.id}
                          className="space-y-1 px-2 py-2"
                        >
                          <button
                            type="button"
                            onClick={() => locate(redline.mark.id)}
                            aria-label={`Locate redline ${redline.number}`}
                            aria-current={
                              params.get('annotation') === redline.mark.id
                                ? 'true'
                                : undefined
                            }
                            className="flex min-h-10 w-full items-start gap-2 rounded text-left hover:bg-[#fbf6f1] aria-[current=true]:bg-[#fbf6f1]"
                          >
                            <span className="shrink-0 rounded bg-[#fbede5] px-1.5 py-1 font-mono text-xs text-[#b4410f]">
                              #{redline.number}
                            </span>
                            <span className="w-full break-words py-0.5">
                              {redline.note?.body || 'Drawing markup'}
                            </span>
                          </button>
                          <p className="text-xs text-[#5e5950]">
                            {[
                              redline.note?.author?.display_name,
                              redline.mark.audience === 'internal'
                                ? 'Internal'
                                : 'Shared',
                              redline.open ? null : 'Resolved',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                          {redline.fix && (
                            <p className="text-xs font-medium">
                              {redlineAssignmentText(redline.fix, people)}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-x-3">
                            {onOpenDiscussion && (
                              <button
                                type="button"
                                className="auth-link min-h-10 text-xs"
                                onClick={() =>
                                  onOpenDiscussion(redline.mark.id)
                                }
                              >
                                Open discussion
                              </button>
                            )}
                            {assignments.data?.canAssign &&
                              (people.length > 0 || redline.fix) &&
                              (redline.open || redline.fix) && (
                                <AssignFix redline={redline} people={people} />
                              )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
            </section>
          )
        })}
    </section>
  )
}

function AssignFix({
  redline,
  people,
}: {
  redline: Redline
  people: RedlinePerson[]
}) {
  const qc = useQueryClient()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [person, setPerson] = useState('')
  const [due, setDue] = useState('')
  const [token, setToken] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: async (assignee: string | null) => {
      const { error } = await supabase.rpc('save_design_redline_fix', {
        p_annotation_id: redline.mark.id,
        p_assignee_id: assignee,
        p_due_on: assignee && due ? due : null,
        p_expected_token: token,
      })
      if (error) throw error
    },
    onSuccess: async (_, assignee) => {
      await qc.invalidateQueries({ queryKey: ['design-redline-fixes'] })
      toast.success(assignee ? 'Fix assigned' : 'Assignment removed')
      setOpen(false)
    },
    onError: () =>
      void qc.invalidateQueries({ queryKey: ['design-redline-fixes'] }),
  })

  function changeOpen(next: boolean) {
    if (save.isPending) return
    if (next) {
      setPerson(redline.fix?.assigneeId ?? '')
      setDue(redline.fix?.dueOn ?? '')
      setToken(redline.fix?.token ?? null)
      save.reset()
    }
    setOpen(next)
  }

  const eligible = people.some((item) => item.id === person)
  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <button type="button" className="auth-link min-h-10 text-xs">
          {redline.fix ? 'Edit assignment' : 'Assign fix'}
        </button>
      </DialogTrigger>
      <DialogContent className="lign-warm">
        <DialogTitle>Assign fix for redline #{redline.number}</DialogTitle>
        <DialogDescription>
          Only the project design team sees this assignment.
        </DialogDescription>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (eligible && !save.isPending) save.mutate(person)
          }}
        >
          <label className="block text-sm font-medium" htmlFor={id + '-person'}>
            Assign to
            <select
              id={id + '-person'}
              className="auth-field mt-1 w-full"
              value={person}
              onChange={(event) => setPerson(event.target.value)}
              required
            >
              <option value="">Select a team member</option>
              {person && !eligible && (
                <option value={person} disabled>
                  Former team member
                </option>
              )}
              {people.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-medium" htmlFor={id + '-due'}>
            Due date (optional)
            <input
              id={id + '-due'}
              type="date"
              className="auth-field mt-1 w-full"
              value={due}
              onChange={(event) => setDue(event.target.value)}
            />
          </label>
          {save.isError && (
            <p role="alert" className="text-sm text-[#b4410f]">
              {humanizeError(save.error)}
            </p>
          )}
          <DialogFooter>
            {redline.fix && (
              <Button
                type="button"
                size="lg"
                variant="ghost"
                disabled={save.isPending}
                onClick={() => save.mutate(null)}
              >
                Remove assignment
              </Button>
            )}
            <Button
              type="submit"
              size="lg"
              disabled={!eligible || save.isPending}
            >
              {save.isPending ? 'Saving…' : 'Save assignment'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
