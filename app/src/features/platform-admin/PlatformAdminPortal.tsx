import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, NavLink, Navigate, Outlet } from 'react-router'
import { toast } from 'sonner'
import { Wordmark } from '@/auth/AuthShell'
import { useSession } from '@/auth/SessionProvider'
import { useIsDedicatedPlatformAdmin } from '@/features/access/accessRequests'
import { supabase } from '@/lib/supabase'
import { FullPageLoader } from '@/ui/full-page-loader'
import { Button } from '@/ui/button'
import { Input } from '@/ui/input'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/ui/dialog'
import './platform-admin.css'

function InviteOwnerDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const [error, setError] = useState('')
  const invitation = useMutation({
    mutationFn: async (fields: FormData) => {
      const { data, error } = await supabase.rpc('invite_studio_owner', {
        p_name: fields.get('name'),
        p_email: fields.get('email'),
        p_company: fields.get('studio'),
        p_team_size: fields.get('size'),
      })
      if (error) throw error
      const delivery = await supabase.functions.invoke('send-emails', {
        body: { request_id: data },
      })
      return Boolean(
        delivery.data?.sent && !delivery.error && !delivery.data?.failed,
      )
    },
    onSuccess: (sent) => {
      toast.success(
        sent ? 'Owner invitation sent' : 'Owner invitation queued for delivery',
      )
      onClose()
      void qc.invalidateQueries({ queryKey: ['access-requests'] })
      void qc.invalidateQueries({ queryKey: ['email-outbox'] })
    },
    onError: (error) => {
      const { code, message } = error as { code?: string; message?: string }
      setError(
        ['PT409', '22023', '23514'].includes(code ?? '') && message
          ? message
          : 'Could not invite the studio owner. Please try again.',
      )
    },
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (invitation.isPending) return
    setError('')
    invitation.mutate(new FormData(event.currentTarget))
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !invitation.isPending) onClose()
      }}
    >
      <DialogContent
        size="md"
        className="lign-warm"
        dismissDisabled={invitation.isPending}
      >
        <DialogHeader>
          <DialogTitle>Invite a studio owner</DialogTitle>
          <DialogDescription>
            They’ll get a welcome email to set their password and activate their
            studio.
          </DialogDescription>
        </DialogHeader>
        <form className="modal-form" onSubmit={submit}>
          <DialogBody className="platform-admin-fields">
            {error && (
              <p role="alert" className="platform-admin-error">
                {error}
              </p>
            )}
            <label htmlFor="owner-name">Full name</label>
            <Input
              id="owner-name"
              name="name"
              autoComplete="name"
              required
              maxLength={120}
              disabled={invitation.isPending}
            />
            <label htmlFor="owner-email">Work email</label>
            <Input
              id="owner-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              disabled={invitation.isPending}
            />
            <label htmlFor="owner-studio">Studio name</label>
            <Input
              id="owner-studio"
              name="studio"
              autoComplete="organization"
              required
              maxLength={120}
              disabled={invitation.isPending}
            />
            <label htmlFor="owner-size">Team size</label>
            <select
              id="owner-size"
              name="size"
              className="auth-field"
              defaultValue="1"
              disabled={invitation.isPending}
            >
              <option value="1">Just them</option>
              <option value="2-5">2–5 people</option>
              <option value="6-20">6–20 people</option>
              <option value="21-50">21–50 people</option>
              <option value="51-200">51–200 people</option>
              <option value="200+">200+ people</option>
            </select>
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={onClose}
              disabled={invitation.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={invitation.isPending}>
              {invitation.isPending ? 'Sending…' : 'Send owner invitation'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function Component() {
  const { user, isLoading, signOut } = useSession()
  const access = useIsDedicatedPlatformAdmin()
  const [inviting, setInviting] = useState(false)
  if (isLoading || (user && access.isLoading))
    return <FullPageLoader label="Checking admin access" />
  if (!user) return <Navigate to="/admin/sign-in" replace />

  return (
    <div className="lign-warm platform-admin">
      <header className="platform-admin-topbar">
        <div className="platform-admin-brand">
          <Wordmark />
          <span>Admin</span>
        </div>
        <div className="platform-admin-account">
          <span>{user.email}</span>
          <Button variant="secondary" onClick={() => void signOut()}>
            Sign out
          </Button>
        </div>
      </header>
      {access.data === true ? (
        <main className="platform-admin-main">
          <div className="platform-admin-toolbar">
            <nav aria-label="LIGN admin sections">
              <NavLink to="/admin" end>
                Access requests
              </NavLink>
              <NavLink to="/admin/owners">Owner accounts</NavLink>
            </nav>
            <Button onClick={() => setInviting(true)}>
              Invite studio owner
            </Button>
          </div>
          <Outlet />
        </main>
      ) : (
        <main className="platform-admin-main platform-admin-access">
          <h1 className="auth-display">
            {access.isError
              ? 'Could not check admin access'
              : 'Platform admin access required'}
          </h1>
          {access.isError ? (
            <Button onClick={() => void access.refetch()}>Try again</Button>
          ) : (
            <>
              <p>
                Sign out and use your dedicated LIGN platform admin account.
              </p>
              <Link className="auth-link" to="/dashboard">
                Return to LIGN
              </Link>
            </>
          )}
        </main>
      )}
      {access.data === true && inviting && (
        <InviteOwnerDialog onClose={() => setInviting(false)} />
      )}
    </div>
  )
}
