import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { LogOut } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/ui/dropdown-menu'
import { Modal } from '@/ui/dialog'
import { useSession } from '@/auth/SessionProvider'
import { useProfileName } from '@/auth/useProfileName'
import { profileInitials } from '@/lib/profileInitials'

export function UserMenu({ settings }: { settings?: string }) {
  const { user, signOut } = useSession()
  const navigate = useNavigate()
  const profileName = useProfileName()
  const [profile, setProfile] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const name = profileName ?? user?.email ?? 'Signed in'
  return <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button ref={trigger} type="button" className="shell-avatar" aria-label="Account menu" title="Account menu">
          {profileInitials(name)}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="lign-warm shell-menu shell-account-menu">
        <DropdownMenuLabel className="shell-account-label"><strong>{name}</strong>{user?.email !== name && <span>{user?.email}</span>}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => setProfile(true)}>Profile</DropdownMenuItem>
        {settings && <DropdownMenuItem asChild><Link to={settings}>Settings</Link></DropdownMenuItem>}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={async () => { await signOut(); navigate('/sign-in', { replace: true }) }}>
          <LogOut size={16} /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {profile && <Modal title="Profile" subtitle={name} className="lign-warm" onClose={() => setProfile(false)}
      onCloseAutoFocus={(event) => { event.preventDefault(); trigger.current?.focus() }}>
      <dl className="shell-help-list"><div><dt>Email</dt><dd>{user?.email}</dd></div></dl>
    </Modal>}
  </>
}
