import { describe, it, expect } from 'vitest'
import {
  rotatePoint,
  unrotatePoint,
  rotatedBounds,
  markBounds,
  isRenderablePosition,
  markColour,
} from '../model'
describe('drawing coordinates remain anchored to the original page', () => {
  for (const angle of [0, 90, 180, 270])
    it(`round-trips corners and arbitrary pen points at ${angle} degrees`, () => {
      for (const p of [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
        { x: 0.17, y: 0.83 },
        { x: 0.9, y: 0.04 },
      ]) {
        const result = unrotatePoint(rotatePoint(p, angle), angle)
        expect(result.x).toBeCloseTo(p.x, 12)
        expect(result.y).toBeCloseTo(p.y, 12)
      }
    })
  it('maps a clockwise rotated pin back to the unrotated page', () => {
    expect(unrotatePoint({ x: 0.25, y: 0.35 }, 90)).toEqual({
      x: 0.35,
      y: 0.75,
    })
  })
  it('keeps a rectangular markup within the page after rotation', () => {
    const bounds = rotatedBounds({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }, 90)
    expect(bounds.x).toBeCloseTo(0.4)
    expect(bounds.y).toBeCloseTo(0.1)
    expect(bounds.w).toBeCloseTo(0.4)
    expect(bounds.h).toBeCloseTo(0.3)
  })
  it('uses the complete freehand path, including interior extrema, for bounds', () => {
    const b = markBounds([
      { x: 0.2, y: 0.4 },
      { x: 0.8, y: 0.1 },
      { x: 0.3, y: 0.9 },
    ])
    expect(b.x).toBeCloseTo(0.2)
    expect(b.y).toBeCloseTo(0.1)
    expect(b.w).toBeCloseTo(0.6)
    expect(b.h).toBeCloseTo(0.8)
  })
})

describe('legacy geometry is safe to render', () => {
  it('ignores malformed stored coordinates and paths', () => {
    for (const value of [
      null,
      [],
      { x: '0.2', y: 0.3 },
      { x: Infinity, y: 0 },
      { x: 0.2, y: 0.3, w: 0.1, h: 0.1, points: {} },
      {
        x: 0.2,
        y: 0.3,
        w: 0.1,
        h: 0.1,
        points: [
          { x: 0.1, y: 0 },
          { x: 3, y: 0 },
        ],
      },
    ])
      expect(isRenderablePosition(value, true)).toBe(false)
  })
  it('preserves valid original pins and regions', () => {
    expect(isRenderablePosition({ x: 0.2, y: 0.3 }, false)).toBe(true)
    expect(isRenderablePosition({ x: 0.2, y: 0.3, w: 0.4, h: 0.5 }, true)).toBe(
      true,
    )
  })
  it('keeps untrusted paint-server URLs out of SVG styles', () => {
    expect(
      markColour({ x: 0, y: 0, color: 'url(https://example.test/paint)' }),
    ).toBe('#C2410C')
  })
})
