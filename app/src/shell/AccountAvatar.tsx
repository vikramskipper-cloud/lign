import { Avatar, AvatarFallback, AvatarImage } from '@/ui/avatar'
import { profileInitials } from '@/lib/profileInitials'

export function AccountAvatar({ name, url }: { name: string; url?: string | null }) {
  return <Avatar className="account-avatar" aria-hidden="true">
    <AvatarImage src={url ?? undefined} alt="" referrerPolicy="no-referrer" />
    <AvatarFallback>{profileInitials(name)}</AvatarFallback>
  </Avatar>
}
