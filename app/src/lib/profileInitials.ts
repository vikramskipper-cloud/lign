/** Keep display-name and email fallbacks consistent across avatar surfaces. */
export function profileInitials(label?: string | null): string {
  const name = label?.split('@')[0]?.normalize('NFC') ?? ''
  return name.match(/[\p{L}\p{N}]/gu)?.slice(0, 2).join('').toUpperCase() || '?'
}
