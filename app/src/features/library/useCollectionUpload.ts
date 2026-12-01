import { useState } from 'react'
import { planningRpc } from '@/features/planning/queries'
import { humanizeError } from '@/features/shared/errors'
import { useLibraryAction, uploadLibrary } from './queries'
import { useLibraryDirty } from './LibraryActivity'
export interface PendingUpload {
  id: string
  file: File
  fileId?: string
  state: 'queued' | 'uploading' | 'failed' | 'done'
  error?: string
}
export function useCollectionUpload(
  org: string,
  collectionId: string,
  itemCount: number,
) {
  const [entries, setEntries] = useState<PendingUpload[]>([]),
    [error, setError] = useState(''),
    action = useLibraryAction()
  const pending = entries.some((e) => e.state !== 'done'),
    clearDirty = useLibraryDirty(pending)
  const update = (id: string, patch: Partial<PendingUpload>) =>
    setEntries((old) => old.map((e) => (e.id === id ? { ...e, ...patch } : e)))
  const upload = async (batch: PendingUpload[]) => {
    setEntries(batch)
    await action.run(async () => {
      for (const entry of batch) {
        if (entry.state === 'done') continue
        update(entry.id, { state: 'uploading', error: undefined })
        try {
          const fileId = entry.fileId ?? (await uploadLibrary(org, entry.file))
          update(entry.id, { fileId })
          await planningRpc('save_library_item', {
            p_collection_id: collectionId,
            p_title:
              entry.file.name.replace(/\.[^.]+$/, '').slice(0, 200) ||
              entry.file.name,
            p_description: '',
            p_file_id: fileId,
          })
          update(entry.id, { state: 'done' })
        } catch (e) {
          update(entry.id, { state: 'failed', error: humanizeError(e) })
        }
      }
    })
  }
  const add = (files: File[]) => {
    if (action.busy || !files.length) return
    if (pending) {
      setError('Retry or remove failed uploads before adding more files.')
      return
    }
    if (
      files.length > 20 ||
      files.some((f) => !f.size || f.size > 52428800) ||
      itemCount + files.length > 100
    ) {
      setError(
        'Choose up to 20 files, each between 1 byte and 50 MB; up to 100 items per collection.',
      )
      return
    }
    setError('')
    void upload(
      files.map((file) => ({ id: crypto.randomUUID(), file, state: 'queued' })),
    )
  }
  return {
    entries: entries.filter((e) => e.state !== 'done'),
    busy: action.busy,
    error: error || action.error,
    add,
    retry: () => void upload(entries),
    remove: (id: string) => {
      setEntries((old) => old.filter((e) => e.id !== id))
    },
    clear: () => {
      clearDirty()
      setEntries([])
    },
    pending,
  }
}
