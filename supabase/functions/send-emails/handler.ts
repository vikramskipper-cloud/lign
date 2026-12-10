import { createClient } from 'npm:@supabase/supabase-js@2.109.0'
import { activationUrl, invitationRoute, renderEmail, sendGridEmail, type EmailJob } from '../_shared/email.ts'

const env = (name: string) => {
  const value = Deno.env.get(name)
  if (!value) throw new Error(`Missing server configuration: ${name}`)
  return value
}

export async function handleEmailRequest(request: Request): Promise<Response> {
  // CORS grants no authority. Every non-cron request must have a valid staff JWT.
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Content-Type': 'application/json' }
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers })
  if (request.method === 'OPTIONS') return reply({})
  if (request.method !== 'POST') return reply({ error: 'POST required' }, 405)

  try {
    const service = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } })
    const bearer = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? ''
    const workerToken = Deno.env.get('EMAIL_WORKER_TOKEN')
    const isWorker = Boolean(workerToken && bearer === workerToken)
    let outboxId: string | null = null
    let workerMode: 'all' | 'invitations' | 'reminders' = 'all'
    if (isWorker) {
      try {
        const text = await request.text()
        const body: unknown = text.trim() ? JSON.parse(text) : {}
        if (!body || typeof body !== 'object' || Array.isArray(body)) return reply({ error: 'Expected a JSON object' }, 400)
        if (Object.keys(body).some((key) => key !== 'outbox_id' && key !== 'invitations_only' && key !== 'crm_reminders_only')) return reply({ error: 'Unsupported worker request field' }, 400)
        if ('invitations_only' in body || 'crm_reminders_only' in body) {
          if (Object.keys(body).length !== 1) return reply({ error: 'Choose one worker mode' }, 400)
          if ('invitations_only' in body && body.invitations_only === true) workerMode = 'invitations'
          else if ('crm_reminders_only' in body && body.crm_reminders_only === true) workerMode = 'reminders'
          else return reply({ error: 'Choose one worker mode' }, 400)
        }
        if ('outbox_id' in body) {
          const id = body.outbox_id
          if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
            return reply({ error: 'outbox_id must be a UUID' }, 400)
          }
          outboxId = id
        }
      } catch {
        return reply({ error: 'Expected a JSON object' }, 400)
      }
    } else {
      const { data: identity, error } = await service.auth.getUser(bearer)
      if (error || !identity.user) return reply({ error: 'Authentication required' }, 401)
      const { data: admin } = await service.from('platform_admins').select('profile_id').eq('profile_id', identity.user.id).maybeSingle()
      if (!admin) return reply({ error: 'LIGN staff only' }, 403)
      const body = await request.json()
      if (typeof body.request_id !== 'string') return reply({ error: 'request_id required' }, 400)
      const { data: queued, error: queueError } = await service.from('email_outbox').select('id')
        .eq('dedupe_key', `access-decision:${body.request_id}`).eq('status', 'queued').maybeSingle()
      if (queueError) throw queueError
      if (!queued) return reply({ sent: 0, failed: 0 })
      outboxId = queued.id
    }

    // Validate before taking leases; missing credentials must leave jobs untouched.
    const apiKey = env('SENDGRID_API_KEY')
    const from = env('EMAIL_FROM')
    const appUrl = env('APP_URL')
    if (!/^https:\/\//.test(appUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(appUrl)) throw new Error('APP_URL must use HTTPS')
    const { data: jobs, error } = workerMode === 'invitations'
      ? await service.rpc('claim_invitation_email_batch')
      : workerMode === 'reminders' ? await service.rpc('claim_crm_reminder_batch')
      : await service.rpc('claim_email_batch', { p_outbox_id: outboxId })
    if (error) throw error
    let sent = 0
    let failed = 0
    for (const job of (jobs ?? []) as EmailJob[]) {
      const update = async (values: Record<string, unknown>) => {
        const { data, error } = await service.from('email_outbox').update(values)
          .eq('id', job.id).eq('lock_token', job.lock_token).select('id').single()
        if (error || !data) throw new Error('Could not update delivery lease')
      }
      try {
        const approved = job.template === 'access_request_approved'
        const adminSetup = job.template === 'platform_admin_setup'
        const invitation = ['org_invitation', 'workspace_member_invitation', 'stakeholder_invitation'].includes(job.template)
        let returnTo = '/dashboard'
        if (approved) {
          // Re-check approval at send time. Old queued records have no request_id.
          let query = service.from('access_requests').select('id, name, company').eq('email', job.to_email).eq('status', 'approved')
          if (typeof job.payload.request_id === 'string') query = query.eq('id', job.payload.request_id)
          const { data: access, error } = await query.order('decided_at', { ascending: false }).limit(1).single()
          if (error || !access?.company) throw new Error('Approved request needs a company name')
          job.payload = { ...job.payload, name: access.name, company: access.company, request_id: access.id }
        }
        if (adminSetup) {
          const profileId = job.payload.profile_id
          if (typeof profileId !== 'string') throw new Error('Missing platform admin account')
          const { data: operator, error: operatorError } = await service.from('platform_admins')
            .select('profile:profiles!platform_admins_profile_id_fkey(email)')
            .eq('profile_id', profileId).maybeSingle()
          const profile = operator?.profile as unknown as { email: string } | null
          const { data: separate, error: separationError } = await service.rpc('lign_platform_account_is_separate', {
            p_user_id: profileId,
          })
          if (operatorError || separationError || !separate || profile?.email.toLowerCase() !== job.to_email.toLowerCase()) {
            throw new Error('Platform admin account is no longer eligible')
          }
          returnTo = '/admin'
        }
        if (invitation) {
          returnTo = invitationRoute(job.payload)
          // Do not create an auth account for a revoked, claimed, or expired invite.
          const table = job.template === 'org_invitation' ? 'organization_invitations' : 'invitations'
          const { data: invite, error } = await service.from(table).select('status, expires_at, email').eq('id', job.payload.invitation_id).single()
          if (error || !invite || invite.status !== 'sent' || new Date(invite.expires_at).getTime() <= Date.now() || invite.email.toLowerCase() !== job.to_email.toLowerCase()) throw new Error('Invitation is no longer valid')
          if (job.template === 'stakeholder_invitation') {
            const { data: context, error: contextError } = await service.rpc('get_project_invitation_context', { p_invitation_id: job.payload.invitation_id })
            if (contextError || !context?.projects?.length) throw new Error('No active projects for this invitation')
            job.payload.context_name = context.studio
            job.payload.studio_website = typeof context.website === 'string' ? context.website : null
            job.payload.projects = context.projects
            if (typeof context.logoPath === 'string') {
              job.payload.logo_url = service.storage.from('studio-logos').getPublicUrl(context.logoPath).data.publicUrl
            } else delete job.payload.logo_url
            const projectIds = [...new Set(context.projects.map((project: { id: string }) => project.id))]
            if (projectIds.length === 1) returnTo += '?project=' + encodeURIComponent(String(projectIds[0]))
          }
          job.payload.claim_url = new URL(returnTo, appUrl).toString()
        }
        if (job.template === 'crm_approval_reminder') {
          const { data: current, error } = await service.rpc('crm_reminder_is_current', { p_outbox: job.id })
          if (error) throw error
          if (!current) {
            await update({ status: 'failed', payload: {}, last_error: 'The contact no longer has a pending request.', locked_until: null, lock_token: null })
            failed++
            continue
          }
          const path = job.payload.path
          if (typeof path !== 'string' || !/^\/workspace\/[a-f0-9-]{36}\/project\/[a-f0-9-]{36}\/(brief|proposal|(?:review|approval)\/[a-f0-9-]{36})$/.test(path)) {
            throw new Error('Invalid reminder destination')
          }
          job.payload.claim_url = new URL(path, appUrl).toString()
        }
        if (job.template === 'crm_discovery_quote') {
          const { data: current, error } = await service.rpc('crm_discovery_quote_email_is_current', { p_outbox: job.id })
          if (error) throw error
          if (!current) {
            await update({ status: 'failed', payload: {}, last_error: 'This discovery quote is no longer current.', locked_until: null, lock_token: null })
            failed++
            continue
          }
          const token = job.payload.token
          if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw new Error('Invalid discovery quote link')
          const url = new URL('/discovery-quote', appUrl)
          url.hash = new URLSearchParams({ quote: token }).toString()
          job.payload.claim_url = url.toString()
        }
        if (job.template === 'crm_website_enquiry') {
          const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
          const { enquiry_id: enquiry, org_id: org } = job.payload
          if (typeof enquiry !== 'string' || !uuid.test(enquiry) || typeof org !== 'string' || !uuid.test(org)) {
            throw new Error('Invalid enquiry notification')
          }
          job.payload.claim_url = new URL(`/crm/enquiries/${enquiry}?org=${org}`, appUrl).toString()
        }
        let passwordUrl = typeof job.payload.activation_url === 'string' ? job.payload.activation_url : undefined
        if ((approved || invitation || adminSetup) && !passwordUrl) {
          const { data: profile, error: lookupError } = await service.from('profiles').select('id').eq('email', job.to_email).maybeSingle()
          if (lookupError) throw lookupError
          if (adminSetup && !profile) throw new Error('Platform admin account no longer exists')
          if (approved || adminSetup || !profile) {
            let type: 'invite' | 'recovery' = profile ? 'recovery' : 'invite'
            let result = await service.auth.admin.generateLink(type === 'invite'
              ? { type: 'invite', email: job.to_email, options: { data: { display_name: String(job.payload.name || job.to_email) } } }
              : { type: 'recovery', email: job.to_email })
            const accountExists = ['email_exists', 'email_exists_unconfirmed'].includes(result.error?.code ?? '')
            if (approved && accountExists && type === 'invite') {
              type = 'recovery'
              result = await service.auth.admin.generateLink({ type, email: job.to_email })
            }
            // Another invitation may have provisioned this account concurrently.
            // Its password link stays valid, and this email carries its own claim link.
            if (!(invitation && accountExists)) {
              if (result.error || !result.data.properties?.hashed_token) throw new Error('Could not prepare password setup link')
              passwordUrl = activationUrl(appUrl, result.data.properties.hashed_token, type, returnTo)
              job.payload.activation_url = passwordUrl
              await update({ payload: job.payload })
            }
          }
        }
        await sendGridEmail(apiKey, from, job.to_email, renderEmail(job, passwordUrl))
        await update({ status: 'sent', sent_at: new Date().toISOString(), payload: {}, last_error: null, locked_until: null, lock_token: null })
        sent++
      } catch {
        failed++
        // Keep secrets and password links out of errors visible to operators.
        await update({ status: job.attempts >= 5 ? 'failed' : 'queued', last_error: job.template.startsWith('crm_') ? 'CRM email delivery failed.' : 'Delivery failed. Check sender configuration or resend the welcome email.', locked_until: new Date(Date.now() + 60_000).toISOString(), lock_token: null })
      }
    }
    return reply({ sent, failed })
  } catch {
    return reply({ error: 'Email delivery unavailable. Check server configuration.' }, 503)
  }
}
