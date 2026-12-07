import { createContext, useContext, useEffect } from 'react'

export const MainLoadingContext = createContext<((message: string) => void) | null>(null)

export function useMainLoading(message: string) {
  const setMessage = useContext(MainLoadingContext)
  useEffect(() => {
    if (!message || !setMessage) return
    setMessage(message)
    return () => setMessage('')
  }, [message, setMessage])
}
