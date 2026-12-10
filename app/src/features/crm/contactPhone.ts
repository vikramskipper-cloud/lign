import { parseContactPhone } from '@/lib/phoneNumbers'

export function displayContactPhone(value: string) {
  return value.startsWith('+') ? parseContactPhone(value)?.formatInternational() ?? value : value
}
