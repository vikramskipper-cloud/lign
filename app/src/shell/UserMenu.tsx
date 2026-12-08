import { Link } from 'react-router'
import { Bell, LogOut, UserRound } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/ui/dropdown-menu'
import { useSession } from '@/auth/SessionProvider'
import { usePersonalProfile, useProfileName } from '@/auth/useProfileName'
import { useAccountSignOut } from '@/auth/useAccountSignOut'
import { AccountAvatar } from './AccountAvatar'

export function UserMenu({ active }: { active: boolean }) {
  const { user } = useSession()
  const { data } = usePersonalProfile()
  const name = useProfileName() ?? user?.email ?? 'Signed in'
  const signOut = useAccountSignOut()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="shell-avatar" aria-label="Account menu" title="Account menu" data-account-active={active}>
          <AccountAvatar name={name} url={data?.avatar_url} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="lign-warm shell-menu shell-user-menu">
        <DropdownMenuLabel className="shell-account-label">
          <AccountAvatar name={name} url={data?.avatar_url} />
          <div className="shell-account-identity">
            <strong>{name}</strong>
            {user?.email && <span>{user.email}</span>}
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild><Link to="/account"><UserRound size={16} aria-hidden="true" /> Account settings</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link to="/account/notifications"><Bell size={16} aria-hidden="true" /> Notification preferences</Link></DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="shell-menu-secondary" onSelect={() => void signOut()}>
          <LogOut size={16} aria-hidden="true" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
