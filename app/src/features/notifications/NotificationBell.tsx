import { useEffect } from 'react'
import { Link, useNavigate } from 'react-router'
import { Bell } from 'lucide-react'
import { useNavigationContext } from '@/shell/navigationContext'
import { useOrganizationBadge } from './organizationQueries'

export function NotificationBell() {
  const { organizationId } = useNavigationContext()
  const query = useOrganizationBadge(organizationId)
  const navigate = useNavigate()
  const to = organizationId ? `/notifications?org=${organizationId}` : '/notifications'
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'n' || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      const target = event.target
      if (target instanceof HTMLElement && (['INPUT','TEXTAREA','SELECT'].includes(target.tagName) || target.isContentEditable)) return
      event.preventDefault(); navigate(to)
    }
    window.addEventListener('keydown',handler)
    return () => window.removeEventListener('keydown',handler)
  }, [to,navigate])
  return <Link to={to} className="relative inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink)]" aria-label={`Notifications (${query.data ?? 0} unread)`}><Bell size={17}/>{Boolean(query.data)&&<span className="absolute -right-1 -top-1 rounded-full bg-brand px-1.5 text-[11px] font-semibold text-white">{Math.min(query.data!,99)}</span>}</Link>
}
