const currencies = ['USD', 'INR', 'AED', 'GBP', 'SGD', 'EUR', 'AUD', 'CAD', 'CHF', 'HKD', 'JPY', 'NZD', 'SAR', 'ZAR']
const currencyNames = new Intl.DisplayNames(['en'], { type: 'currency' })
const zones = Intl.supportedValuesOf?.('timeZone') ?? ['America/New_York', 'Asia/Kolkata', 'Asia/Dubai', 'Europe/London', 'Asia/Singapore']

export function zoneChoices(current: string) {
  const now = new Date()
  return [...new Set(['UTC', ...zones.filter((zone) => zone !== 'Asia/Calcutta'), 'Asia/Kolkata', current])].map((value) => {
    const parts = new Intl.DateTimeFormat('en', { timeZone: value, timeZoneName: 'longOffset' }).formatToParts(now)
    const offset = parts.find((part) => part.type === 'timeZoneName')?.value?.replace('GMT', 'UTC')
    return { value, label: `(${offset === 'UTC' ? 'UTC+00:00' : offset ?? 'UTC'}) ${value}` }
  })
}

export function currencyChoices(current: string) {
  return [...new Set([...currencies, current])].map((value) => ({
    value, label: `${value} — ${currencyNames.of(value) ?? value}`,
  }))
}
