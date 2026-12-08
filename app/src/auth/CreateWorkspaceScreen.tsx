import * as React from 'react'
import { Navigate, useNavigate } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { browserRegionalDefaults } from '@/lib/browserRegionalDefaults'
import { qk } from '@/lib/queryKeys'
import { useSession } from '@/auth/SessionProvider'
import { useAccessCheck } from '@/auth/useAccessCheck'
import { AuthShell, BuildString, Wordmark } from '@/auth/AuthShell'
import { FullPageLoader } from '@/ui/full-page-loader'
import { persistLastWorkspace } from '@/shell/WorkspaceSwitcher'
import { DisciplineChoices } from '@/features/organization/DisciplineChoices'
import { useMyOrganizations } from '@/shell/orgQueries'
import '@/styles/auth-theme.css'

/**
 * An account that can open no workspace but can do something about it. Two
 * shapes arrive here, and they need different copy:
 *
 *   1. An APPROVED APPLICANT founding their company. A name and discipline defaults create the
 *      organisation and its first workspace; asking someone to distinguish the
 *      two before they have seen either is how first runs get abandoned.
 *   2. An org owner/admin whose organisation has no workspace yet. The
 *      organisation already has a name, so this only names a workspace in it.
 *
 * Case 1 is keyed on lign_may_found_organization(), NOT on "does an
 * organisation exist" and not on "I belong to none". Under APP 022 many
 * organisations coexist, so their existence says nothing; and an orgless
 * account sees zero of them whether it is an approved founder or a stranger
 * who just signed up. Only the server can tell those apart, because the
 * approval lives in access_requests, which only platform admins may read.
 *
 * /no-access handles everyone else with nothing to open: you are waiting on an
 * invitation or on approval, and no amount of form filling will fix that.
 */

/** Same shape create_project_full derives for projects: lowercase, hyphenated. */
function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

export function CreateWorkspaceScreen() {
  const { session, user, isLoading, signOut } = useSession()
  const access = useAccessCheck()
  const orgs = useMyOrganizations()
  const navigate = useNavigate()
  const qc = useQueryClient()

  const [disciplines,setDisciplines]=React.useState<string[]>([])
  const [name, setName] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const nameRef = React.useRef<HTMLInputElement>(null)
  const errorRef = React.useRef<HTMLDivElement>(null)
  // Ref, not state: a double click fires twice before React re-renders, and
  // two workspaces from one intent is a mess to unpick.
  const inFlight = React.useRef(false)

  React.useEffect(() => { nameRef.current?.focus() }, [])
  React.useEffect(() => { if (error) errorRef.current?.focus() }, [error])

  // The organisation to create inside, if there already is one. Null means
  // create_workspace founds the organisation too — the branch the server now
  // permits only for an approved applicant or for LIGN staff.
  const targetOrgId = access.data?.adminOrgIds?.[0] ?? null
  const targetOrg = orgs.data?.find((o) => o.id === targetOrgId) ?? null

  const create = useMutation({
    mutationFn: async (workspaceName: string): Promise<string> => {
      const defaults = browserRegionalDefaults()
      const { data, error: rpcError } = await supabase.rpc(targetOrgId?'create_workspace':'create_workspace_with_design_profile', {
        p_name: workspaceName,
        p_slug: slugify(workspaceName) || 'workspace',
        ...(targetOrgId ? { p_organization_id: targetOrgId }
          : { p_disciplines: disciplines, p_time_zone: defaults.timeZone, p_currency: defaults.currency }),
      })
      if (rpcError) throw rpcError
      return data as string
    },
  })

  if (isLoading) return <FullPageLoader label="Signing you in" />
  if (!session) return <Navigate to="/sign-in" replace />
  if (access.isLoading) return <FullPageLoader label="Signing you in" />
  // Already has somewhere to go — this screen is first-run only.
  if (access.data && !access.data.needsWorkspace) return <Navigate to="/dashboard" replace />

  const trimmed = name.trim()

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (inFlight.current) return
    if (!trimmed) {
      setError('Give your workspace a name.')
      nameRef.current?.focus()
      return
    }
    if (trimmed.length > 120) {
      setError('Max 120 characters.')
      nameRef.current?.focus()
      return
    }

    inFlight.current = true
    setError(null)
    create.mutate(trimmed, {
      onSuccess: async (workspaceId) => {
        persistLastWorkspace(workspaceId)
        // refetchType 'all', and awaited, for a specific reason. Both of these
        // queries are INACTIVE here — nothing on this screen subscribes to the
        // workspace list — and a plain invalidate only marks inactive queries
        // stale, so the await resolved instantly and we navigated with the
        // caches still saying this account had nowhere to go. The result was a
        // visible bounce: /dashboard read "no workspace", sent us back to
        // /welcome, which read the now-fresh data and sent us forward again.
        await Promise.all([
          qc.invalidateQueries({ queryKey: qk.workspaces(), refetchType: 'all' }),
          qc.invalidateQueries({ queryKey: ['access-check'], refetchType: 'all' }),
        ])
        navigate('/dashboard', { replace: true })
      },
      onError: (err) => {
        inFlight.current = false
        const code = (err as { code?: string } | null)?.code
        // The server suffixes colliding slugs rather than failing, so 23505
        // here means something other than the name clashing.
        const message = (err as { message?: string } | null)?.message ?? ''
        setError(
          // APP 022. ORG_ALREADY_EXISTS is gone — the singleton it enforced
          // was removed — but it is still mapped, because a stale cached
          // bundle hitting an older deployment would otherwise fall through to
          // the generic connection message and mislead.
          message.includes('ORG_NOT_PERMITTED')
            ? 'Creating an organisation needs an approved access request for this email address.'
            : message.includes('ORG_ALREADY_EXISTS')
              ? 'This LIGN is already set up. Ask an administrator to invite you.'
              : code === '42501'
                ? "You don't have permission to create a workspace here."
                : "Couldn't create it. Check your connection and try again.",
        )
      },
    })
  }

  const busy = create.isPending

  return (
    <AuthShell>
      <div style={{ width: '100%', maxWidth: 408 }}>
        <div className="lg:hidden" style={{ marginBottom: 28 }}>
          <Wordmark />
        </div>

        <p className="auth-mono" style={{ margin: 0, fontSize: 11.5, letterSpacing: '0.14em', color: 'var(--attention)' }}>
          {targetOrg ? targetOrg.name.toUpperCase() : 'ACCESS APPROVED'}
        </p>
        <h1 className="auth-display" style={{ margin: '14px 0 0' }}>
          {targetOrg ? 'Add a workspace' : 'Name your organisation'}
        </h1>
        <p style={{ margin: '12px 0 0', fontSize: 15, lineHeight: 1.6, color: 'var(--muted)' }}>
          {targetOrg ? (
            <>A workspace holds projects, the people working on them, and their clients.
            Teams, offices or clients usually get one each. You can add more later.</>
          ) : (
            <>Your access has been approved — welcome. Usually your company name. We&apos;ll
            create your organisation and its first workspace under it, with you as owner,
            and you can add more workspaces or rename either later.</>
          )}
        </p>

        {error && (
          <div
            ref={errorRef}
            role="alert"
            tabIndex={-1}
            style={{
              marginTop: 20, background: 'var(--error-bg)', border: '1px solid var(--error-border)',
              borderRadius: 'var(--radius-field)', padding: '11px 13px', fontSize: 13.5,
              color: 'var(--error-text)', outline: 'none',
            }}
          >
            {error}
          </div>
        )}

        <form onSubmit={onSubmit} style={{ marginTop: 24 }}>
          <label
            htmlFor="ws-name"
            style={{ display: 'block', fontSize: 13.5, fontWeight: 500, color: 'var(--ink)', marginBottom: 7 }}
          >
            {targetOrg ? 'Workspace name' : 'Organisation name'}
          </label>
          <input
            ref={nameRef}
            id="ws-name"
            className="auth-field"
            value={name}
            disabled={busy}
            maxLength={120}
            placeholder={targetOrg ? 'e.g. Northgate Team' : 'e.g. Atkinson Studio'}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby="ws-name-help"
            onChange={(e) => { setName(e.target.value); if (error) setError(null) }}
          />
          <p id="ws-name-help" style={{ margin: '7px 0 0', fontSize: 12.5, color: 'var(--faint)' }}>
            {targetOrg
              ? <>Created inside {targetOrg.name}. You&apos;ll be its owner.</>
              : <>You&apos;ll be the owner of both.</>}
          </p>

          {!targetOrgId&&<div style={{marginTop:24}}><DisciplineChoices value={disciplines} onChange={setDisciplines} disabled={busy}/></div>}
          <button
            type="submit"
            className="auth-btn-primary"
            style={{ marginTop: 22 }}
            disabled={!trimmed || busy}
            aria-busy={busy || undefined}
          >
            {busy ? 'Creating…' : targetOrg ? 'Create workspace' : 'Create organisation'}
          </button>
        </form>

        <p style={{ margin: '18px 0 0', fontSize: 13, color: 'var(--muted)' }}>
          Expecting an invitation instead?{' '}
          <button
            type="button"
            onClick={async () => { await signOut(); navigate('/sign-in', { replace: true }) }}
            className="auth-link"
            style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', font: 'inherit' }}
          >
            Sign out
          </button>
          {user?.email ? ` (${user.email})` : ''}
        </p>

        <div style={{ marginTop: 32 }}>
          <BuildString />
        </div>
      </div>
    </AuthShell>
  )
}
