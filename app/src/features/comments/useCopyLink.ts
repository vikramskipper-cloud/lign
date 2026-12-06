import * as React from 'react'
import { toast } from 'sonner'
import { useCopyLinkDialog } from '@/ui/dialog'

export type LinkKind =
  | 'comment'
  | 'annotation'
  | 'review'
  | 'reviewer'
  | 'approval'
  | 'approver'
  // APP 008 — Requirements
  | 'requirement'
  | 'requirement-code'
  // APP 010 — Notifications
  | 'notification'
  | 'inbox'

/**
 * Copies a canonical /deep/<kind>/:id URL to the clipboard.
 * Uses the current origin so links are portable across environments.
 * Opens the link for manual copying when clipboard access is unavailable.
 */
export function useCopyLink() {
  const showCopyLink = useCopyLinkDialog()
  return React.useCallback(async (kind: LinkKind, id: string) => {
    const url = `${window.location.origin}/deep/${kind}/${id}`
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url)
        toast.success('Link copied')
        return
      }
      throw new Error('clipboard unavailable')
    } catch {
      showCopyLink(url)
    }
  }, [showCopyLink])
}
