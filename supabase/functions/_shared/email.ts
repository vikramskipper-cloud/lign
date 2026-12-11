export interface EmailJob {
  id: string
  to_email: string
  template: string
  payload: Record<string, unknown>
  attempts: number
  lock_token: string
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
}

export function activationUrl(appUrl: string, tokenHash: string, type: 'invite' | 'recovery', returnTo = '/dashboard'): string {
  const url = new URL('/set-password', appUrl)
  url.hash = new URLSearchParams({ token_hash: tokenHash, type, returnTo }).toString()
  return url.toString()
}

export function invitationRoute(payload: Record<string, unknown>): string {
  const route = payload.claim_route
  const token = payload.token
  if ((route !== '/invite' && route !== '/org-invite') || typeof token !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(token)) {
    throw new Error('Invalid invitation link')
  }
  return `${route}/${token}`
}

function emailAction(url: unknown, label: string) {
  return `<p><a href="${escapeHtml(url)}">${label}</a></p>`
}

export function renderEmail(job: EmailJob, passwordUrl?: string): { subject: string; html: string } {
  const name = escapeHtml(job.payload.name || 'there')
  if (job.template === 'access_request_received') {
    return { subject: 'We received your LIGN access request', html: `<p>Hi ${name},</p><p>We received your request. LIGN will review it and email you a welcome link if approved.</p>` }
  }
  if (job.template === 'access_request_declined') {
    return { subject: 'Your LIGN access request', html: `<p>Hi ${name},</p><p>Thank you for your interest. We cannot approve your access request at this time.</p>` }
  }
  const button = passwordUrl ? `<p><a href="${escapeHtml(passwordUrl)}">Set your password</a></p><p>This secure link expires in one hour and can only be used once. If it expires, request a new password link from the sign-in page.</p>` : ''
  if (job.template === 'platform_admin_setup') {
    if (!passwordUrl) throw new Error('Platform admin password setup link required')
    return {
      subject: 'Set up your LIGN Admin account',
      html: `<p>Hi ${name},</p><p>Set a password for your dedicated LIGN Admin account. Then sign in with ${escapeHtml(job.to_email)}.</p>${button}`,
    }
  }
  if (job.template === 'access_request_approved') {
    if (!passwordUrl) throw new Error('Password setup link required')
    return {
      subject: 'Welcome to LIGN — set your password',
      html: `<p>Hi ${name},</p><p>Your access request has been approved. Welcome to LIGN!</p><p>Set your password to activate <strong>${escapeHtml(job.payload.company)}</strong>. You will be its organisation owner. Then sign in with ${escapeHtml(job.to_email)} and your new password.</p>${button}`,
    }
  }
  if (job.template === 'crm_discovery_quote') {
    const studio = String(job.payload.studio || 'Your studio').replace(/[\r\n]/g, ' ')
    const { work, deliverable, fee, currency, timing, next_step } = job.payload
    const summary = typeof fee === 'string' && typeof currency === 'string'
      ? [
        ['Work', work],
        ['What you’ll receive', deliverable],
        ['Discovery fee', Number(fee) === 0 ? 'Complimentary' : new Intl.NumberFormat('en', {
          style: 'currency', currency, currencyDisplay: 'code', minimumFractionDigits: 0, maximumFractionDigits: 2,
        }).format(Number(fee))],
        ['Timing', timing],
        ['After acceptance', next_step],
      ].map(([label, value]) => `<p><strong>${label}</strong><br>${escapeHtml(value).replace(/\r?\n/g, '<br>')}</p>`).join('')
      : ''
    return {
      subject: `Discovery quote from ${studio}`,
      html: `<p>${escapeHtml(studio)} sent you a discovery quote for <strong>${escapeHtml(job.payload.title)}</strong>.</p>${summary}${emailAction(job.payload.claim_url, 'View discovery quote')}<p>Use this link to accept the quote or request changes. The link expires in 30 days.</p>`,
    }
  }
  if (job.template === 'crm_website_enquiry') {
    return {
      subject: 'New enquiry from your website',
      html: `<p>A new website enquiry arrived for ${escapeHtml(job.payload.studio)}.</p>${emailAction(job.payload.claim_url, 'Open enquiry')}`,
    }
  }
  if (job.template === 'crm_approval_reminder') {
    const project = String(job.payload.project || 'your project')
    const item = String(job.payload.item || 'your request') + (Number.isInteger(job.payload.version) ? ' V' + job.payload.version : '')
    const action = job.payload.kind === 'review' ? 'Open review' : 'Open request'
    return {
      subject: `Reminder: ${item} · ${project}`.replace(/[\r\n]/g, ' '),
      html: `<p>Hi ${name},</p><p>${escapeHtml(project)} is waiting for your response on <strong>${escapeHtml(item)}</strong>.</p>${emailAction(job.payload.claim_url, action)}`,
    }
  }
  if (['org_invitation', 'workspace_member_invitation', 'stakeholder_invitation'].includes(job.template)) {
    const context = String(job.payload.context_name || 'LIGN').replace(/[\r\n]/g, ' ')
    const projects = Array.isArray(job.payload.projects) ? job.payload.projects : []
    const roles: Record<string, string> = { approver: 'Approver', reviewer: 'Reviewer', observer: 'Viewer', delivery: 'Delivery recipient' }
    const assignments = projects.length
      ? '<ul>' + projects.map((p) => `<li>${escapeHtml(p.name)} · ${escapeHtml(roles[p.role] ?? 'Project participant')}</li>`).join('') + '</ul>'
      : ''
    const action = job.template === 'stakeholder_invitation' ? 'Accept project invitation' : 'Accept invitation'
    const claim = emailAction(job.payload.claim_url, action)
    const logo = typeof job.payload.logo_url === 'string' && job.payload.logo_url.startsWith('https://')
      ? `<img src="${escapeHtml(job.payload.logo_url)}" alt="${escapeHtml(context)}" width="48" height="48" />` : ''
    const website = job.template === 'stakeholder_invitation' && typeof job.payload.studio_website === 'string' && /^https?:\/\//i.test(job.payload.studio_website)
      ? `<a href="${escapeHtml(job.payload.studio_website)}">${escapeHtml(context)}</a>` : escapeHtml(context)
    const note = typeof job.payload.invite_message === 'string' && job.payload.invite_message.trim()
      ? '<p>' + escapeHtml(job.payload.invite_message).replace(/\r?\n/g, '<br />') + '</p>' : ''
    return { subject: `You are invited to ${context}`, html: `${logo}<p>You have been invited to ${website}.</p>${assignments}${note}${button}${claim}` }
  }
  throw new Error('Unknown email template')
}

/** Separately injectable for delivery tests. Provider errors must never expose links or keys. */
export async function sendGridEmail(apiKey: string, from: string, to: string, message: { subject: string; html: string }, fetcher: typeof fetch = fetch): Promise<void> {
  const response = await fetcher('https://api.sendgrid.com/v3/mail/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      personalizations: [{ to: [{ email: to }] }],
      from: { email: from, name: 'LIGN' },
      subject: message.subject,
      content: [{ type: 'text/html', value: message.html }],
      tracking_settings: { click_tracking: { enable: false, enable_text: false }, open_tracking: { enable: false } },
    }),
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`Email provider rejected delivery (${response.status})`)
}
