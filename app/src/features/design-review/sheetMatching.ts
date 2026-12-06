export type SheetLabels = (string | null)[]
export type SheetMatches = Map<number, number>

export function sheetLabel(label: string | null | undefined) {
  const value = label?.trim()
  return value && !/^\d+$/.test(value) ? value : null
}

function uniqueLabels(labels: SheetLabels) {
  const pages = new Map<string, number | null>()
  labels.forEach((label, index) => {
    const key = sheetLabel(label)?.normalize('NFKC').toUpperCase()
    if (key) pages.set(key, pages.has(key) ? null : index + 1)
  })
  return pages
}

/** PDF labels identify sheets. An unlabeled page or a duplicate needs a manual match. */
export function matchSheets(
  left: SheetLabels,
  right: SheetLabels,
  manual: SheetMatches,
): SheetMatches {
  const earlier = uniqueLabels(left)
  const later = uniqueLabels(right)
  const used = new Set(manual.values())
  const pairs = new Map(manual)
  for (const [key, page] of earlier) {
    const match = later.get(key)
    if (page && match && !manual.has(page) && !used.has(match))
      pairs.set(page, match)
  }
  return pairs
}
