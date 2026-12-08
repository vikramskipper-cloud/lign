import { useEffect, useRef, useState } from 'react'
import { env } from '@/env'
import { supabase } from '@/lib/supabase'
import { Button } from '@/features/planning/PlanningButton'
import { Modal } from '@/ui/dialog'

const types: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

export async function uploadStudioLogo(org: string, file: File, onProgress: (progress: number) => void) {
  const suffix = types[file.type]
  if (!suffix) throw new Error('Choose a PNG, JPEG or WebP logo.')
  const { data, error } = await supabase.auth.getSession()
  if (error || !data.session) throw new Error('Sign in again before uploading a logo.')
  const path = org + '/' + crypto.randomUUID() + '.' + suffix
  await new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('POST', new URL('/storage/v1/object/studio-logos/' + path, env.supabaseUrl))
    request.setRequestHeader('Authorization', 'Bearer ' + data.session!.access_token)
    request.setRequestHeader('apikey', env.supabaseAnonKey)
    request.setRequestHeader('Content-Type', file.type)
    request.timeout = 45_000
    const fail = () => reject(new Error('The logo could not be uploaded. Try again.'))
    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress(Math.round(event.loaded / event.total * 100))
    })
    request.onload = () => { if (request.status >= 200 && request.status < 300) resolve(); else fail() }
    request.onerror = fail
    request.ontimeout = fail
    request.send(file)
  })
  return path
}

function LogoCrop({ file, close, apply }: { file: File; close: () => void; apply: (file: File) => void }) {
  const image = useRef<HTMLImageElement>(null)
  const [source, setSource] = useState('')
  const [zoom, setZoom] = useState(1)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [cropping, setCropping] = useState(false)
  useEffect(() => {
    const url = URL.createObjectURL(file)
    setSource(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  function finish() {
    const img = image.current
    if (!img || !ready) return
    const size = Math.min(img.naturalWidth, img.naturalHeight) / zoom
    const canvas = document.createElement('canvas')
    const outputSize = Math.min(512, Math.max(256, Math.round(size)))
    canvas.width = canvas.height = outputSize
    const context = canvas.getContext('2d')
    if (!context) { setError('The logo could not be cropped.'); return }
    setCropping(true)
    context.drawImage(img, (img.naturalWidth - size) / 2, (img.naturalHeight - size) / 2, size, size, 0, 0, outputSize, outputSize)
    canvas.toBlob((result) => {
      setCropping(false)
      if (!result || result.size > 3 * 1024 * 1024) { setError('The cropped logo exceeds the upload limit.'); return }
      apply(new File([result], 'studio-logo.' + (types[result.type] ?? 'png'), { type: result.type }))
    }, 'image/webp', .9)
  }

  return <Modal title="Crop logo" subtitle="Preview the square logo your clients will see." className="lign-warm"
    onClose={() => { if (!cropping) close() }} footer={<>
      <Button variant="secondary" disabled={cropping} onClick={close}>Cancel</Button>
      <Button disabled={!ready || cropping} onClick={finish}>Use logo</Button>
    </>}>
    <div className="studio-logo-crop">{source && <img ref={image} src={source} alt="Square crop preview"
      style={{ transform: `scale(${zoom})` }}
      onLoad={(event) => {
        const { naturalWidth, naturalHeight } = event.currentTarget
        const valid = Math.min(naturalWidth, naturalHeight) >= 256
        setReady(valid)
        if (!valid) setError('Choose an image at least 256 × 256 px.')
      }}
      onError={() => setError('This image could not be opened.')} />}</div>
    <label className="studio-crop-range">Zoom
      <input type="range" min={1} max={3} step={.05} value={zoom} disabled={!ready || cropping}
        onChange={(event) => setZoom(Number(event.target.value))} />
    </label>
    {error && <p role="alert" className="studio-settings-error">{error}</p>}
  </Modal>
}

export function StudioLogoPicker({ logo, name, disabled, editable, progress, choose, remove }: {
  logo?: string
  name: string
  disabled: boolean
  editable: boolean
  progress: number | null
  choose: (file: File) => void
  remove: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File>()
  const [error, setError] = useState('')
  function load(image?: File) {
    if (!image || disabled || !editable) return
    setError('')
    if (!types[image.type] || image.size > 3 * 1024 * 1024) { setError('Choose a PNG, JPEG or WebP up to 3 MB.'); return }
    setFile(image)
  }
  const preview = <>
    {logo ? <img src={logo} alt="Studio logo preview" /> : <span aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>}
    {progress !== null && <progress value={progress} max={100} aria-label="Logo upload progress" />}
  </>
  return <>
    <div className="studio-logo-field">
      {editable ? <>
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" aria-label="Logo file" hidden
          onChange={(event) => { load(event.target.files?.[0]); event.target.value = '' }} />
        <button className="studio-logo-preview" type="button" aria-label="Choose studio logo" disabled={disabled}
          onClick={() => input.current?.click()} onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => { event.preventDefault(); load(event.dataTransfer.files[0]) }}>{preview}</button>
        <Button variant="secondary" className="studio-logo-upload" type="button" disabled={disabled} onClick={() => input.current?.click()}>Upload</Button>
        {logo && <button className="management-text-button" type="button" disabled={disabled}
          onClick={() => { setError(''); remove() }}>Remove</button>}
      </> : <span className="studio-logo-preview">{preview}</span>}
    </div>
    {error && <p className="studio-settings-error" role="alert">{error}</p>}
    {file && <LogoCrop file={file} close={() => setFile(undefined)}
      apply={(result) => { choose(result); setFile(undefined) }} />}
  </>
}
