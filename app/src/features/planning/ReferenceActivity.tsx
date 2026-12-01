import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useBlocker } from 'react-router'
export const ReferenceSaving = createContext(false)
export const ReferenceUnsaved = createContext(false)
export const ReferenceActivity = createContext<(delta: number) => void>(
  () => {},
)
const ReferenceDrafts = createContext<(id: string, dirty: boolean) => void>(
  () => {},
)
export function useReferenceDirty(dirty: boolean) {
  const id = useId(),
    register = useContext(ReferenceDrafts)
  useEffect(() => {
    register(id, dirty)
    return () => register(id, false)
  }, [id, dirty, register])
  return () => register(id, false)
}
/** Guard both incomplete edits and the upload -> file registration transaction. */
function ReferenceNavigationGuard({
  active,
  dirty,
}: {
  active: boolean
  dirty: boolean
}) {
  const blocker = useBlocker(active || dirty)
  useEffect(() => {
    if (blocker.state === 'blocked') {
      if (
        window.confirm(
          active
            ? 'A reference save is in progress. Leave this page?'
            : 'Discard unsaved reference changes?',
        )
      )
        blocker.proceed()
      else blocker.reset()
    }
  }, [blocker, active])
  return null
}
export function ReferenceSaveGuard({
  children,
  onDirtyChange,
}: {
  children: ReactNode
  onDirtyChange?: (dirty: boolean) => void
}) {
  const count = useRef(0),
    drafts = useRef(new Set<string>()),
    [active, setActive] = useState(0),
    [dirty, setDirty] = useState(false)
  const activity = useCallback((delta: number) => {
    count.current = Math.max(0, count.current + delta)
    setActive(count.current)
  }, [])
  const register = useCallback((id: string, value: boolean) => {
    if (value) drafts.current.add(id)
    else drafts.current.delete(id)
    setDirty(drafts.current.size > 0)
  }, [])
  useEffect(() => {
    onDirtyChange?.(active > 0 || dirty)
  }, [active, dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])
  useEffect(() => {
    if (!active && !dirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [active, dirty])
  return (
    <ReferenceSaving.Provider value={active > 0}>
      {!onDirtyChange && (
        <ReferenceNavigationGuard active={active > 0} dirty={dirty} />
      )}
      <ReferenceUnsaved.Provider value={dirty}>
        <ReferenceActivity.Provider value={activity}>
          <ReferenceDrafts.Provider value={register}>
            {children}
          </ReferenceDrafts.Provider>
        </ReferenceActivity.Provider>
      </ReferenceUnsaved.Provider>
    </ReferenceSaving.Provider>
  )
}
