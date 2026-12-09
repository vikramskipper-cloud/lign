import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/min'

const countriesByCurrency: Record<string, CountryCode> = {
  AED: 'AE', AUD: 'AU', CAD: 'CA', GBP: 'GB', INR: 'IN', JPY: 'JP', NZD: 'NZ',
  SAR: 'SA', SGD: 'SG', USD: 'US', ZAR: 'ZA',
}
const countriesByTimeZone: Record<string, CountryCode> = {
  'Asia/Calcutta': 'IN', 'Asia/Kolkata': 'IN', 'Asia/Dubai': 'AE', 'Asia/Singapore': 'SG',
  'Asia/Riyadh': 'SA', 'Europe/London': 'GB', 'Europe/Paris': 'FR', 'Europe/Berlin': 'DE',
  'Europe/Madrid': 'ES', 'Europe/Rome': 'IT', 'Europe/Amsterdam': 'NL', 'Europe/Dublin': 'IE',
  'America/Toronto': 'CA', 'America/Vancouver': 'CA',
}

export function normalizeContactPhone(value: string, regional?: { timeZone?: string; currency?: string }) {
  const text = value.trim()
  if (!text) return text
  const country = countriesByTimeZone[regional?.timeZone ?? ''] ?? countriesByCurrency[regional?.currency ?? '']
  const parsed = parsePhoneNumberFromString(text, { defaultCountry: country, extract: false })
  return parsed?.isPossible() && !parsed.ext ? parsed.number : text
}

export function displayContactPhone(value: string) {
  return value.startsWith('+') ? parsePhoneNumberFromString(value, { extract: false })?.formatInternational() ?? value : value
}
