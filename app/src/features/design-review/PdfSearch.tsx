import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { sheetLabel, type SheetLabels } from './sheetMatching'

interface SearchResult {
  page: number
  count: number
  before: string
  match: string
  after: string
}

function pageResult(
  page: number,
  text: string,
  pattern: RegExp,
): SearchResult | null {
  pattern.lastIndex = 0
  const first = pattern.exec(text)
  if (!first) return null
  let count = 1
  while (pattern.exec(text)) count++
  const start = first.index
  const end = start + first[0].length
  return {
    page,
    count,
    before:
      (start > 55 ? '…' : '') + text.slice(Math.max(0, start - 55), start),
    match: first[0],
    after: text.slice(end, end + 75) + (text.length > end + 75 ? '…' : ''),
  }
}

export function PdfSearch({
  pdf,
  labels,
  onJump,
  onClose,
}: {
  pdf: PDFDocumentProxy
  labels: SheetLabels | null
  onJump: (page: number) => void
  onClose: () => void
}) {
  const cache = useRef(new Map<number, string>())
  const active = useRef<AbortController | null>(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResult[]>([])
  const [status, setStatus] = useState('')
  const [selected, setSelected] = useState<number | null>(null)

  useEffect(() => () => active.current?.abort(), [])

  async function search() {
    const term = query.trim()
    if (!term) return
    active.current?.abort()
    const run = new AbortController()
    active.current = run
    setResults([])
    setSelected(null)
    setStatus(`Searching 0 of ${pdf.numPages} pages…`)
    const literal = term
      .split(/\s+/u)
      .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('\\s+')
    const pattern = new RegExp(literal, 'giu')
    let skipped = 0
    let total = 0
    for (let page = 1; page <= pdf.numPages; page += 4) {
      const chunk = Array.from(
        { length: Math.min(4, pdf.numPages - page + 1) },
        (_, index) => page + index,
      )
      const pages = await Promise.all(
        chunk.map(async (number) => {
          try {
            let text = cache.current.get(number)
            if (text === undefined) {
              const content = await (await pdf.getPage(number)).getTextContent()
              text = content.items
                .flatMap((item) => ('str' in item ? [item.str] : []))
                .join(' ')
                .replace(/\s+/gu, ' ')
              if (!run.signal.aborted) cache.current.set(number, text)
            }
            return pageResult(number, text, pattern)
          } catch {
            skipped++
            return null
          }
        }),
      )
      if (run.signal.aborted) return
      const matches = pages.filter(
        (item): item is SearchResult => item !== null,
      )
      total += matches.reduce((sum, item) => sum + item.count, 0)
      if (matches.length) setResults((previous) => [...previous, ...matches])
      setStatus(`Searching ${chunk.at(-1)} of ${pdf.numPages} pages…`)
    }
    const result = total
      ? `${total} ${total === 1 ? 'match' : 'matches'}`
      : 'No matches'
    setStatus(
      skipped
        ? `${result}. ${skipped} ${skipped === 1 ? 'page could' : 'pages could'} not be searched.`
        : result,
    )
  }

  return (
    <section className="review-pdf-search" aria-label="Search this PDF">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void search()
        }}
      >
        <input
          autoFocus
          aria-label="Search PDF text"
          type="search"
          placeholder="Find text on a sheet"
          maxLength={160}
          value={query}
          onChange={(event) => {
            active.current?.abort()
            setQuery(event.target.value)
            setResults([])
            setSelected(null)
            setStatus('')
          }}
        />
        <button type="submit" disabled={!query.trim()}>
          Find
        </button>
        <button type="button" onClick={onClose}>
          Close search
        </button>
      </form>
      {status && (
        <p className="review-muted" role="status">
          {status}
        </p>
      )}
      {!!results.length && (
        <ul aria-label="PDF search results">
          {results.map((item) => {
            const name = sheetLabel(labels?.[item.page - 1])
            return (
              <li key={item.page}>
                <button
                  type="button"
                  aria-current={selected === item.page ? 'page' : undefined}
                  onClick={() => {
                    setSelected(item.page)
                    onJump(item.page)
                  }}
                >
                  <strong>
                    {name
                      ? `Sheet ${name} · page ${item.page}`
                      : `Page ${item.page}`}{' '}
                    · {item.count} {item.count === 1 ? 'match' : 'matches'}
                  </strong>
                  <span>
                    {item.before}
                    <mark>{item.match}</mark>
                    {item.after}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
