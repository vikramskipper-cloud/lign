import { useEffect, useRef } from 'react'
import type { Blocker } from 'react-router'
import { useConfirm } from './dialog'

export function useNavigationConfirm(blocker: Blocker, description: string) {
  const confirm = useConfirm()
  const active = useRef(false)
  useEffect(() => {
    if (blocker.state !== 'blocked' || active.current) return
    active.current = true
    void confirm({
      title: 'Leave this page?',
      description,
      confirmLabel: 'Leave page',
      tone: 'danger',
    }).then((proceed) => {
      active.current = false
      if (proceed) blocker.proceed()
      else blocker.reset()
    })
  }, [blocker, confirm, description])
}
