import { Fragment } from 'react'
import { profileInitials } from '@/lib/profileInitials'
import { notificationActor, notificationSentence, type DrawerNotification } from './drawerModel'

export function NotificationAvatar({ row }: { row: DrawerNotification }) {
  const actor = notificationActor(row)
  return actor
    ? <span aria-hidden="true" className="notification-avatar">{profileInitials(actor)}</span>
    : <span aria-hidden="true" className="notification-avatar notification-system">l<span>.</span></span>
}

export function NotificationSentence({ row }: { row: DrawerNotification }) {
  return notificationSentence(row).map((part, index) => typeof part === 'string'
    ? <Fragment key={index}>{part}</Fragment>
    : <strong key={index}>{part.bold}</strong>)
}
