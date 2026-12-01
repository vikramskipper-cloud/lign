import { useEffect, useRef, useState } from 'react'
import { useLibraryAction } from './queries'
import { useLibraryDirty } from './LibraryActivity'

/** Debounce edits, serialize writes and retain unsaved input on CAS conflicts. */
export function useLibraryAutosave<T>(
  value: T,
  valid: boolean,
  remoteVersion: number,
  save: (value: T, version: number) => Promise<unknown>,
) {
  const action = useLibraryAction(),
    current = JSON.stringify(value)
  const [saved, setSaved] = useState(current),
    [failed, setFailed] = useState(''),
    [retry, setRetry] = useState(0)
  const version = useRef(remoteVersion),
    operation = useRef(save)
  operation.current = save
  const dirty = current !== saved,
    clearDirty = useLibraryDirty(dirty)
  const conflict = !action.busy && remoteVersion !== version.current
  useEffect(() => {
    if (!dirty || !valid || action.busy || failed === current || conflict)
      return
    const timer = window.setTimeout(async () => {
      const result = await action.run(() =>
        operation.current(JSON.parse(current) as T, version.current),
      )
      if (result.ok) {
        version.current += 1
        setSaved(current)
        setFailed('')
      } else setFailed(current)
    }, 650)
    return () => window.clearTimeout(timer)
  }, [current, saved, valid, action.busy, failed, retry, conflict])
  return {
    busy: action.busy,
    dirty,
    error: action.error,
    conflict,
    retry: () => {
      setFailed('')
      setRetry((n) => n + 1)
    },
    clearDirty,
    status:
      action.error || conflict
        ? 'Not saved'
        : dirty || action.busy
          ? 'Saving…'
          : '✓ Saved',
  }
}
