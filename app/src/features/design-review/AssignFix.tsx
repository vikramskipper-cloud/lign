import { useId, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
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
  DialogBody,
  DialogHeader,
} from '@/ui/dialog'
import type { RedlineFix, RedlinePerson } from './redlineFixes'

export function AssignFix({
  annotationId,
  number,
  fix,
  people,
}: {
  annotationId: string
  number: number | undefined
  fix: RedlineFix | undefined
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
        p_annotation_id: annotationId,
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
      setPerson(fix?.assigneeId ?? '')
      setDue(fix?.dueOn ?? '')
      setToken(fix?.token ?? null)
      save.reset()
    }
    setOpen(next)
  }

  const eligible = people.some((item) => item.id === person)
  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <button type="button" className="auth-link min-h-10 text-xs">
          {fix ? 'Edit assignment' : 'Assign fix'}
        </button>
      </DialogTrigger>
      <DialogContent size="md" className="lign-warm">
        <DialogHeader>
          <DialogTitle>Assign fix for redline #{number}</DialogTitle>
          <DialogDescription>
            Only the project design team sees this assignment.
          </DialogDescription>
        </DialogHeader>
        <form
          className="modal-form"

          onSubmit={(event) => {
            event.preventDefault()
            if (eligible && !save.isPending) save.mutate(person)
          }}
        >
          <DialogBody className="space-y-4">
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
              <p role="alert" className="text-sm text-[var(--violet-text)]">
                {humanizeError(save.error)}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            {fix && (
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
            <Button type="submit" size="lg" disabled={!eligible || save.isPending}>
              {save.isPending ? 'Saving…' : 'Save assignment'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
