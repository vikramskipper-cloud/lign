import { describe, expect, it } from 'vitest'
import { defaultPhoneCountry, isPhoneInputTooLong, validContactPhone } from '../phoneNumbers'

describe('phone validation', () => {
  it('uses each country’s valid lengths and prefixes', () => {
    expect(validContactPhone('98765 43210', 'IN')).toBe('+919876543210')
    expect(validContactPhone('98765432100', 'IN')).toBeNull()
    expect(validContactPhone('1234567890', 'US')).toBeNull()
    expect(validContactPhone('020 7946 0958', 'GB')).toBe('+442079460958')
    expect(validContactPhone('020 7946 0958', 'US')).toBeNull()
  })

  it('limits attempted entry without counting country codes or trunk prefixes', () => {
    expect(isPhoneInputTooLong('98765432100', 'IN')).toBe(true)
    expect(isPhoneInputTooLong('+91 98765432100', 'GB')).toBe(true)
    expect(isPhoneInputTooLong('09876543210', 'IN')).toBe(false)
    expect(isPhoneInputTooLong('+91 9876543210 ext. 7', 'IN')).toBe(false)
    expect(isPhoneInputTooLong('020 7946 0958', 'GB')).toBe(false)
    expect(isPhoneInputTooLong('41555526711', 'US')).toBe(true)
  })

  it('accepts international formatting and preserves a valid extension', () => {
    expect(validContactPhone('+1 (415) 555-2671 ext. 21')).toBe('+14155552671 ext. 21')
    expect(validContactPhone('+91 12345')).toBeNull()
    expect(validContactPhone('Call +1 415 555 2671')).toBeNull()
    expect(defaultPhoneCountry({ timeZone: 'Asia/Kolkata', currency: 'USD' })).toBe('IN')
  })
})
