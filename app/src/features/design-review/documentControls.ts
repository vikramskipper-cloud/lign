import { createContext } from 'react'

export const RegisterDocumentReload = createContext<
  ((reload: (() => void) | null) => void) | null
>(null)
