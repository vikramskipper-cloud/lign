import { describe, expect, it } from 'vitest'
import { matchSheets, sheetLabel } from '../sheetMatching'

describe('drawing sheet matches', () => {
  it('keeps sheet identity after insertion and reordering', () => {
    const matches = matchSheets(
      ['A-101', ' A-102 ', 'A-103'],
      ['Cover', 'A-103', 'a-102', 'A-101'],
      new Map(),
    )
    expect(matches).toEqual(
      new Map([
        [1, 4],
        [2, 3],
        [3, 2],
      ]),
    )
  })
  it('asks for a manual match when a label is absent, numeric, or ambiguous', () => {
    const matches = matchSheets(
      ['1', 'A-102', 'A-102', 'A-103'],
      ['1', 'A-103', 'A-103', null],
      new Map(),
    )
    expect(matches.size).toBe(0)
    expect(sheetLabel('1')).toBeNull()
    expect(sheetLabel('S-01')).toBe('S-01')
  })
  it('gives an explicit match precedence on both sides', () => {
    const matches = matchSheets(
      ['A-101', 'A-102', 'A-103'],
      ['A-103', 'A-102', 'A-101'],
      new Map([[1, 2]]),
    )
    expect(matches).toEqual(
      new Map([
        [1, 2],
        [3, 1],
      ]),
    )
  })
})
