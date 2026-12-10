import { getCountries, parseIncompletePhoneNumber, parsePhoneNumberFromString, validatePhoneNumberLength, type CountryCode } from 'libphonenumber-js/max'

export const PHONE_ERROR = 'Enter a valid phone number for the selected country.'
export type PhoneRegion = { timeZone?: string; currency?: string }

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

export function defaultPhoneCountry(regional?: PhoneRegion): CountryCode {
  const zone = regional?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const localCountry = new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale).region
  return countriesByTimeZone[zone] ?? countriesByCurrency[regional?.currency ?? '']
    ?? getCountries().find((country) => country === localCountry) ?? 'US'
}

export function parseContactPhone(value: string, country?: CountryCode) {
  return parsePhoneNumberFromString(value.trim(), { defaultCountry: country, extract: false })
}

export function isPhoneInputTooLong(value: string, country: CountryCode) {
  const parsed = parseContactPhone(value, country)
  const digits = parseIncompletePhoneNumber(value)
  const international = digits.startsWith('+')
  const isIndian = international ? digits.startsWith('+91') : country === 'IN'
  // With +91 shown separately, collect the ten-digit contact number without the trunk prefix.
  const nationalDigits = parsed?.nationalNumber ?? (international ? digits.slice(3) : digits.replace(/^0/, ''))
  return (isIndian && nationalDigits.length > 10)
    || (parsed?.ext?.length ?? 0) > 6
    || validatePhoneNumberLength(value, country) === 'TOO_LONG'
}

export function validContactPhone(value: string, country?: CountryCode) {
  const parsed = parseContactPhone(value, country)
  if (!parsed?.isValid() || (parsed.ext && !/^\d{1,6}$/.test(parsed.ext))) return null
  if (country && !value.trim().startsWith('+') && parsed.country !== country) return null
  return parsed.number + (parsed.ext ? ' ext. ' + parsed.ext : '')
}
