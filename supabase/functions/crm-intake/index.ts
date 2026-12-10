import { createClient } from 'npm:@supabase/supabase-js@2.109.0'
import { parsePhoneNumberFromString } from 'npm:libphonenumber-js@1.13.18/max'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, idempotency-key, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const lengths: Record<string, number> = {
  name: 120, company: 160, email: 254, phone: 40,
  requirements: 5000, projectType: 160, location: 160, budget: 120, timeline: 200, source: 80,
}

function respond(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
}

async function readBody(request: Request) {
  const reader = request.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder()
  let total = 0
  let raw = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > 24_000) { await reader.cancel(); return null }
      raw += decoder.decode(value, { stream: true })
    }
    return JSON.parse(raw + decoder.decode())
  } finally { reader.releaseLock() }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (request.method !== 'POST') return respond(405, { message: 'Use POST.' })
  const url = Deno.env.get('SUPABASE_URL')
  const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !secret) return respond(503, { message: 'Enquiries are temporarily unavailable.' })
  const webhook = new URL(request.url).pathname.endsWith('/webhook')
  const body = await readBody(request).catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return respond(400, { message: 'Send a valid enquiry.' })
  const token = webhook ? request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1] : body.token
  const idempotency = webhook ? request.headers.get('idempotency-key') : body.submissionId
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return respond(403, { message: 'This enquiry link is unavailable.' })
  if (typeof idempotency !== 'string' || !/^[A-Za-z0-9:_-]{8,120}$/.test(idempotency)) {
    return respond(400, { message: 'Provide a unique submission ID or Idempotency-Key.' })
  }
  if (!webhook && typeof body.website === 'string' && body.website.trim()) return respond(200, { received: true })

  const data: Record<string, string> = {}
  for (const [field, max] of Object.entries(lengths)) {
    if (webhook ? field === 'projectType' || field === 'location' : field === 'source') continue
    const value = body[field]
    if (value === undefined || value === null) continue
    if (typeof value !== 'string' || value.trim().length > max) return respond(400, { message: 'Check the enquiry field lengths.' })
    data[field] = value.trim()
  }
  const address = request.headers.get('cf-connecting-ip') ?? request.headers.get('x-real-ip')
  const hash = address && !webhook
    ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret + ':' + token + ':' + address))))
        .map((byte) => byte.toString(16).padStart(2, '0')).join('')
    : null
  const service = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } })
  if (!webhook && data.phone) {
    const phone = parsePhoneNumberFromString(data.phone, { extract: false })
    if (phone?.isValid() && (!phone.ext || /^\d{1,6}$/.test(phone.ext))) {
      data.phone = phone.number + (phone.ext ? ' ext. ' + phone.ext : '')
    } else {
      // Forms with Phone switched off already ignore the phone field.
      const { data: form, error } = await service.rpc('crm_public_website_form', { p_token: token })
      if (error) return respond(503, { message: 'Could not validate the enquiry. Try again.' })
      if (form?.fields?.phone) return respond(400, { message: 'Enter a valid phone number with its country code.' })
    }
  }
  const { data: id, error } = await service.rpc('crm_submit_intake', {
    p_channel: webhook ? 'webhook' : 'form', p_token: token, p_idempotency: idempotency, p_data: data, p_fingerprint: hash,
  })
  if (!error) return respond(200, webhook ? { received: true, enquiryId: id } : { received: true })
  if (error.code === '42501') return respond(403, { message: 'This enquiry link is unavailable.' })
  if (error.code === 'PT429') return respond(429, { message: 'Too many submissions. Try again shortly.' })
  if (error.code === '22023' || error.code === '23514' || error.code === '22001') {
    return respond(400, { message: 'Check the contact information and project requirements.' })
  }
  console.error('CRM intake failed', error.code)
  return respond(503, { message: 'Could not receive your enquiry. Try again.' })
})
