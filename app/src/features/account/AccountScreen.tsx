import { useContext, useState, type FormEvent, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Monitor } from 'lucide-react'
import { Link, Navigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { useAccountSignOut } from '@/auth/useAccountSignOut'
import { useSession } from '@/auth/SessionProvider'
import { usePersonalProfile } from '@/auth/useProfileName'
import { supabase } from '@/lib/supabase'
import { AccountAvatar } from '@/shell/AccountAvatar'
import { SidebarDisplay, accountNavigation, sidebarModes } from '@/shell/ShellNavigation'
import './account.css'

function Card({ title, description, children, danger }: {
  title: string
  description: string
  children: ReactNode
  danger?: boolean
}) {
  return <section className={'account-card' + (danger ? ' account-danger' : '')}>
    <header><h2>{title}</h2><p>{description}</p></header>
    {children}
  </section>
}

function Profile() {
  const { user } = useSession()
  const profile = usePersonalProfile()
  const cache = useQueryClient()
  const [displayDraft, setDisplay] = useState<string>()
  const [fullDraft, setFull] = useState<string>()
  const [removeAvatar, setRemoveAvatar] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const savedFull = user?.user_metadata.full_name
  const fullName = fullDraft ?? (typeof savedFull === 'string' ? savedFull : '')
  const displayName = displayDraft ?? profile.data?.display_name ?? ''
  const avatar = profile.data?.avatar_url
  const changeFull = fullDraft !== undefined && fullName.trim() !== (savedFull ?? '')
  const changeDisplay = displayDraft !== undefined && displayName.trim() !== profile.data?.display_name
  const changeAvatar = removeAvatar && Boolean(avatar)
  const dirty = changeFull || changeDisplay || changeAvatar

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!user || !profile.data || !dirty || busy) return
    setBusy(true)
    setError('')
    try {
      if (changeFull) {
        const { error: authError } = await supabase.auth.updateUser({ data: { full_name: fullName.trim() } })
        if (authError) throw authError
        setFull(undefined)
      }
      if (changeDisplay || changeAvatar) {
        const { data, error: profileError } = await supabase.from('profiles').update({
          ...(changeDisplay ? { display_name: displayName.trim() } : {}),
          ...(changeAvatar ? { avatar_url: null } : {}),
        }).eq('id', user.id).select('display_name, avatar_url').single()
        if (profileError) throw profileError
        await cache.cancelQueries({ queryKey: ['profile-name', user.id] })
        cache.setQueryData(['profile-name', user.id], data)
        setDisplay(undefined)
        setRemoveAvatar(false)
      }
      toast.success('Profile saved.')
    } catch {
      setError('Could not save all your profile changes. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return <Card title="Personal information" description="Manage the details people see when you collaborate in LIGN.">
    {profile.isPending ? <p role="status">Loading profile…</p> : !profile.data ? (
      <p role="alert">Couldn’t load your profile. <button type="button" className="account-link" onClick={() => void profile.refetch()}>Retry</button></p>
    ) : <form className="account-fields" onSubmit={save} aria-busy={busy}>
      <div className="account-profile-avatar">
        <AccountAvatar name={displayName || user?.email || ''} url={removeAvatar ? null : avatar} />
        <div>
          <div className="account-field-label">Profile photo</div>
          <p>Photo uploads are currently unavailable.</p>
          {avatar && <button type="button" className="account-link" disabled={busy} onClick={() => setRemoveAvatar(!removeAvatar)}>
            {removeAvatar ? 'Keep photo' : 'Remove photo'}
          </button>}
        </div>
      </div>
      <div className="account-field-grid">
        <label>Full name<input autoComplete="name" value={fullName} onChange={(event) => setFull(event.target.value)} disabled={busy} /></label>
        <div className="account-field">
          <label htmlFor="account-display-name">Display name</label>
          <input id="account-display-name" autoComplete="nickname" value={displayName} onChange={(event) => setDisplay(event.target.value)} required disabled={busy} aria-describedby="account-display-hint" />
          <small id="account-display-hint">Used in activity and notifications.</small>
        </div>
        <label>Email<input type="email" autoComplete="email" readOnly value={user?.email ?? ''} /></label>
        <label>Job title<input readOnly value="Unavailable" /></label>
      </div>
      {error && <p className="account-error" role="alert">{error}</p>}
      <div className="account-actions">
        <button className="account-button account-primary" type="submit" disabled={!dirty || busy || !displayName.trim()}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>}
  </Card>
}

const notificationTypes = ['Mentions', 'Review requests', 'Approvals & changes', 'Assignments', 'Invitations']

function Notifications() {
  return <Card title="Notification delivery" description="In-app notifications are always on. Email preferences are currently unavailable.">
    <div className="account-table">
      <table>
        <thead><tr><th scope="col">Type</th><th scope="col">In-app</th><th scope="col">Email</th></tr></thead>
        <tbody>{notificationTypes.map((type) => <tr key={type}>
          <th scope="row">{type}</th>
          <td><span className="account-on"><Check size={14} aria-hidden="true" /> On</span></td>
          <td>Unavailable</td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="account-item"><span>Email digest</span><small>Unavailable</small></div>
  </Card>
}

function Preferences() {
  const sidebar = useContext(SidebarDisplay)
  const [draft, setDraft] = useState<typeof sidebarModes[number]['value']>()
  const selection = draft ?? sidebar?.mode
  return <Card title="Display preferences" description="Choose how the sidebar appears on this device.">
    <form className="account-fields" onSubmit={(event) => {
      event.preventDefault()
      if (!sidebar || !selection || selection === sidebar.mode) return
      sidebar.setMode(selection)
      setDraft(undefined)
      toast.success('Preferences saved.')
    }}>
      <div className="account-field">
        <label htmlFor="account-sidebar-display">Sidebar display</label>
        <select id="account-sidebar-display" value={selection} onChange={(event) => setDraft(sidebarModes.find((mode) => mode.value === event.target.value)?.value)}>
          {sidebarModes.map((mode) => <option key={mode.value} value={mode.value}>{mode.label}</option>)}
        </select>
      </div>
      <div className="account-field-grid">
        <div className="account-field">
          <label htmlFor="account-time-zone">Time zone</label>
          <input id="account-time-zone" readOnly value={Intl.DateTimeFormat().resolvedOptions().timeZone} aria-describedby="account-time-zone-hint" />
          <small id="account-time-zone-hint">From this device.</small>
        </div>
        <label>Date format<input readOnly value="App default" /></label>
      </div>
      <div className="account-actions">
        <button className="account-button account-primary" type="submit" disabled={!sidebar || selection === sidebar.mode}>Save</button>
      </div>
    </form>
  </Card>
}

function Security() {
  const signOut = useAccountSignOut()
  const [busy, setBusy] = useState(false)
  async function signOutOthers() {
    setBusy(true)
    try {
      const { error } = await supabase.auth.signOut({ scope: 'others' })
      if (error) throw error
      toast.success('Other sessions signed out.')
    } catch {
      toast.error('Could not sign out other sessions. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return <>
    <Card title="Password" description="Request a secure email link to change your password.">
      <div className="account-actions">
        <Link className="account-button" to="/reset-password">Change password</Link>
      </div>
    </Card>
    <Card title="Active sessions" description="Manage this session or sign out everywhere else. Individual sessions on other devices aren’t shown.">
      <div className="account-item">
        <span><Monitor size={18} aria-hidden="true" /> This browser <small>Current session</small></span>
        <button className="account-link" onClick={() => void signOut()}>Sign out</button>
      </div>
      <div className="account-actions">
        <button className="account-button" onClick={() => void signOutOthers()} disabled={busy}>{busy ? 'Signing out…' : 'Sign out of all other sessions'}</button>
      </div>
    </Card>
    <Card title="Danger zone" description="Self-service account deletion is currently unavailable." danger>
      <div className="account-actions"><button className="account-button" disabled>Delete account</button></div>
    </Card>
  </>
}

export function Component() {
  const { account_tab: tab } = useParams()
  const current = accountNavigation.find(({ path }) => path === (tab ? '/account/' + tab : '/account'))
  if (!current) return <Navigate to="/account" replace />
  return <div className="account-page">
    <h1>{current.label}</h1>
    {tab === 'notifications' ? <Notifications /> : tab === 'preferences' ? <Preferences /> : tab === 'security' ? <Security /> : <Profile />}
  </div>
}
