import { describe, it, expect } from 'vitest'
import {
  personProjects,
  matchesPerson,
  sortTeam,
  type Person,
  type PeopleData,
} from '../peopleModel'
const person = (overrides: Partial<Person> = {}): Person => ({
  id: 'p',
  userId: 'u',
  name: 'Alex Architect',
  email: 'alex@example.test',
  orgMemberId: 'org-member',
  studioRole: 'member',
  workspaces: [],
  externalIds: [],
  projects: [],
  company: null,
  ...overrides,
})
const data: PeopleData = {
  people: [],
  invitations: [],
  workspaces: [
    { id: 'a', name: 'Studio A', status: 'active' },
    { id: 'b', name: 'Studio B', status: 'active' },
  ],
  projects: [
    {
      id: 'one',
      name: 'Courtyard',
      workspaceId: 'a',
      clientEmail: null,
      clientCompany: null,
    },
    {
      id: 'two',
      name: 'Private project',
      workspaceId: 'b',
      clientEmail: null,
      clientCompany: null,
    },
  ],
}
describe('People access presentation', () => {
  it('shows inherited studio access without inventing project assignments', () => {
    const rows = personProjects(person({ studioRole: 'admin' }), data.projects)
    expect(rows.map((p) => p.id)).toEqual(['one', 'two'])
    expect(
      rows.every((p) => p.access === null && p.inherited === 'Admin'),
    ).toBe(true)
  })
  it('keeps workspace administration inside its workspace', () => {
    const rows = personProjects(
      person({ workspaces: [{ id: 'wm', workspaceId: 'a', role: 'admin' }] }),
      data.projects,
    )
    expect(rows.map((p) => p.id)).toEqual(['one'])
    expect(rows[0].inherited).toBe('Admin')
  })
  it('does not turn studio membership into project access', () => {
    expect(personProjects(person(), data.projects)).toEqual([])
    expect(matchesPerson(person(), 'Private project', '', data)).toBe(false)
  })
  it('searches actual assigned and inherited projects within workspace filters', () => {
    const p = person({ studioRole: 'owner' })
    expect(matchesPerson(p, 'Courtyard', 'a', data)).toBe(true)
    expect(matchesPerson(p, 'Private project', 'a', data)).toBe(false)
    expect(
      matchesPerson(
        person({ orgMemberId: null, studioRole: null }),
        'Alex',
        'b',
        data,
      ),
    ).toBe(false)
  })
  it('sorts owners, admins, then members by name', () => {
    const rows = [
      person({ id: 'z', name: 'Zara' }),
      person({ id: 'admin', name: 'Ben', studioRole: 'admin' }),
      person({ id: 'owner', name: 'Cara', studioRole: 'owner' }),
      person({ id: 'a', name: 'Ava' }),
    ].sort(sortTeam)
    expect(rows.map((p) => p.id)).toEqual(['owner', 'admin', 'a', 'z'])
  })
})
