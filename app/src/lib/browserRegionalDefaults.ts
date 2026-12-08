export function browserRegionalDefaults(timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC') {
  if (timeZone === 'Asia/Calcutta') timeZone = 'Asia/Kolkata'
  const currency = timeZone === 'Asia/Kolkata' || timeZone === 'Asia/Calcutta' ? 'INR'
    : timeZone === 'Asia/Dubai' ? 'AED'
    : ['Europe/London', 'Europe/Jersey', 'Europe/Guernsey', 'Europe/Isle_of_Man', 'GB', 'GB-Eire'].includes(timeZone) ? 'GBP'
    : timeZone === 'Asia/Singapore' ? 'SGD'
    : 'USD'
  return { timeZone, currency }
}
