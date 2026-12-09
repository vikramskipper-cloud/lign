import { useEffect, useRef } from 'react'
import type { Blocker } from 'react-router'
import { useConfirm } from './dialog'

export function useNavigationConfirm(blocker: Blocker, description: string, title = 'Leave this page?', confirmLabel = 'Leave page', cancelLabel?: string) {
  const confirm = useConfirm()
  const active = useRef(false)
  useEffect(() => {
    if (blocker.state !== 'blocked' || active.current) return
    active.current = true
    void confirm({
      title,
      description,
      confirmLabel,
      cancelLabel,
      tone: 'danger',
    }).then((proceed) => {
      active.current = false
      if (proceed) blocker.proceed()
      else blocker.reset()
    })
  }, [blocker, confirm, description, title, confirmLabel, cancelLabel])
}
