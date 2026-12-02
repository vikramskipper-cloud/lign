import { describe, expect, it } from 'vitest'
import {
  splitRequirementCheck,
  withRequirementCheck,
  ownRequirements,
  inheritedSource,
  orderedChildren,
  statusLabel,
  type SpaceRequirement,
} from '../model'
import type { Area } from '@/features/areas/queries'
const area = (id: string, parent: string | null, name = id): Area => ({
  id,
  parent_area_id: parent,
  name,
  path: name,
  depth: parent ? 2 : 1,
  kind: 'Space',
  archived: false,
  description: '',
})
const row = (id: string, areas: string[]): SpaceRequirement => ({
  id,
  code: id,
  title: id,
  status: 'active',
  parent_requirement_id: null,
  areas: areas.map((id) => ({ id, path: id })),
})
describe('combined requirements presentation', () => {
  it('extracts and updates existing acceptance text while preserving scope snapshots and details', () => {
    const original =
      'Site constraints\n\nKind: mandatory\n\nApplies to: entrance\n\nAcceptance: Measure the width\n\nAreas at agreement: Lobby'
    expect(splitRequirementCheck(original).check).toBe('Measure the width')
    expect(withRequirementCheck(original, 'Review the sample')).toBe(
      original.replace('Measure the width', 'Review the sample'),
    )
    expect(withRequirementCheck(original, '')).toBe(
      'Site constraints\n\nKind: mandatory\n\nApplies to: entrance\n\nAreas at agreement: Lobby',
    )
  })
  it('keeps arbitrary descriptions intact and supports multiline checks', () => {
    expect(
      withRequirementCheck('Plain description', 'First line\n\nSecond line'),
    ).toBe('Plain description\n\nAcceptance: First line\n\nSecond line')
    expect(
      splitRequirementCheck('Acceptance: First line\n\nSecond line').check,
    ).toBe('First line\n\nSecond line')
    expect(splitRequirementCheck(null).check).toBe('')
  })
  it('shows a multiply assigned requirement once as an own item', () => {
    const rows = [row('global', []), row('multi', ['front', 'counter'])]
    expect(ownRequirements(rows, 'counter').map((r) => r.id)).toEqual(['multi'])
    expect(ownRequirements(rows, 'project').map((r) => r.id)).toEqual([
      'global',
    ])
  })
  it('labels inherited rows with the nearest actual ancestor without changing membership', () => {
    const areas = [
      area('front', null),
      area('counter', 'front'),
      area('counter-detail', 'counter'),
    ]
    expect(
      inheritedSource(
        row('shared', ['front', 'counter']),
        areas,
        'counter-detail',
      ),
    ).toEqual({ id: 'counter', name: 'counter' })
    expect(inheritedSource(row('global', []), areas, 'counter')).toEqual({
      id: 'project',
      name: 'Whole project',
    })
    expect(inheritedSource(row('other', ['kitchen']), areas, 'counter')).toBe(
      null,
    )
  })
  it('reorders only siblings and excludes archived spaces', () => {
    const areas = [
      area('a', null),
      area('b', null),
      area('child', 'a'),
      { ...area('old', null), archived: true },
    ]
    expect(orderedChildren(areas, null, ['b', 'a']).map((a) => a.id)).toEqual([
      'b',
      'a',
    ])
    expect(areas.find((a) => a.id === 'child')?.parent_area_id).toBe('a')
  })
  it('never exposes archived or superseded enums as status labels', () => {
    expect(statusLabel('archived')).toBe('Retired')
    expect(statusLabel('superseded')).toBe('Retired')
    expect(statusLabel('active')).toBe('Active')
  })
})
