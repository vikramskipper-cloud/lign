import { useQuery } from '@tanstack/react-query'
import { EMAIL_RE } from '@/features/projects/newProject'
import { useSession } from '@/auth/SessionProvider'
import { crmRpc, type ClientKind } from './queries'

export const enquirySources = [
  ['call', 'Call'], ['email', 'Email'], ['whatsapp', 'WhatsApp'], ['referral', 'Referral'], ['walk_in', 'Walk-in'], ['website', 'Website'], ['other', 'Other'],
] as const
export type EnquirySource = typeof enquirySources[number][0]
export const enquirySourceLabels: Record<string, string> = {
  ...Object.fromEntries(enquirySources), form: 'Website form', manual: 'Manual',
}

const phoneFormat = /^\+?[0-9\s().-]+(?:\s*(?:ext\.?|x|#)\s*[0-9]+)?$/i

export function validateEnquiryPerson(person: { name: string; email: string; phone: string }) {
  const name = person.name.trim()
  const email = person.email.trim()
  const phone = person.phone.trim()
  const digits = phone.replace(/(?:ext\.?|x|#)\s*[0-9]+$/i, '').replace(/\D/g, '')
  const validEmail = EMAIL_RE.test(email)
  const validPhone = phoneFormat.test(phone) && digits.length >= 7 && digits.length <= 15
  const nameParts = name.split(/\s+/u).filter((part) => /\p{L}/u.test(part))
  return {
    name: nameParts.length === 0 || /[0-9]/.test(name) ? 'Enter the person’s name using letters.'
      : nameParts.length === 1 && !validEmail && !validPhone ? 'Enter a full name, or add an email or phone for someone with one name.'
      : undefined,
    email: email && !validEmail ? 'Enter a valid email address.' : undefined,
    phone: phone && !validPhone ? 'Enter a valid phone number with 7 to 15 digits.' : undefined,
  }
}

export type EnquiryClient = { id: string; name: string; kind: ClientKind; contactCount: number }
export type EnquiryContact = {
  id: string; name: string; email: string | null; clientId: string; clientName: string; clientKind: ClientKind
}
function fetchEnquiryPeople(org: string, search: string, clientId?: string) {
  return crmRpc<{ clients: EnquiryClient[]; contacts: EnquiryContact[] }>('crm_enquiry_people', {
    p_org: org, p_search: search, p_client: clientId ?? null,
  })
}

type Duplicate = { clientId: string | null; clientName: string | null; clientKind: ClientKind | null; contactId?: string; contactName?: string }

export async function findEnquiryMatch(org: string, { email, name, company }: { email: string; name: string; company: string }) {
  const exact = (name: string, email = '') => crmRpc<Duplicate | null>('crm_client_duplicate', {
    p_org: org, p_name: name, p_email: email, p_client: null,
  })
  if (email.includes('@')) {
    const match = await exact('', email)
    if (match?.clientId) return { field: 'email' as const, ...match }
  }
  for (const field of ['company', 'name'] as const) {
    const text = field === 'company' ? company : name
    if (!text) continue
    const match = await exact(text)
    if (match?.clientId) return { field, ...match }
    if (text.length < 3) continue

    const { clients, contacts } = await fetchEnquiryPeople(org, text)
    if (field === 'name') {
      const exactContacts = contacts.filter((contact) => contact.name.toLowerCase() === text.toLowerCase())
      const matches = exactContacts.length ? exactContacts : contacts.filter((contact) => contact.name.toLowerCase().includes(text.toLowerCase()))
      if (matches.length === 1) {
        const contact = matches[0]
        return { field, clientId: contact.clientId, clientName: contact.clientName, clientKind: contact.clientKind,
          contactId: contact.id, contactName: contact.name }
      }
    }
    if (clients.length === 1) {
      const client = clients[0]
      return { field, clientId: client.id, clientName: client.name, clientKind: client.kind }
    }
  }
  return null
}

export function useEnquiryPeople(org: string, search: string, clientId?: string, enabled = true) {
  const { user } = useSession()
  return useQuery({
    enabled: Boolean(user && org && enabled),
    queryKey: ['crm', org, user?.id, 'enquiry-people', search, clientId],
    queryFn: () => fetchEnquiryPeople(org, search, clientId),
  })
}

export function useEnquiryAssignees(org: string) {
  const { user } = useSession()
  return useQuery({
    enabled: Boolean(user && org),
    queryKey: ['crm', org, user?.id, 'enquiry-assignees'],
    queryFn: () => crmRpc<{ id: string; name: string }[]>('crm_enquiry_assignees', { p_org: org }),
  })
}
