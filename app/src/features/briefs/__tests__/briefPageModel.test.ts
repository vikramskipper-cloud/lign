import { describe, expect, it } from 'vitest'
import {
  clarificationThreads,
  decodeBriefNote,
  encodeBriefNote,
  sectionForQuestion,
  questionProgress,
  isRequiredQuestion,
} from '../briefPageModel'
import { newBriefDocument } from '../model'
const note = (id: string, body: string, at = '2026-12-01T10:00:00Z') => ({
  id,
  body,
  authorName: 'Alex',
  created_at: at,
})
describe('single-page brief presentation', () => {
  it('keeps required questions limited to the existing objective and deliverables', () => {
    expect(
      newBriefDocument()
        .fields.filter((f) => isRequiredQuestion(f.id))
        .map((f) => f.id),
    ).toEqual(['objective', 'deliverables'])
    expect(sectionForQuestion('budget')).toBe('budget-timing')
    expect(sectionForQuestion('stakeholders')).toBe('decision-makers')
    expect(sectionForQuestion('goals-custom')).toBe('goals')
    expect(sectionForQuestion('architecture_site')).toBe('design-details')
  })
  it('counts answered questions without treating whitespace as an answer', () => {
    const d = newBriefDocument()
    d.fields.find((f) => f.id === 'objective')!.answer = 'Build a studio'
    d.fields.find((f) => f.id === 'deliverables')!.answer = '   '
    expect(questionProgress(d.fields, 'goals')).toEqual({
      answered: 1,
      total: 2,
    })
  })
  it('groups append-only clarifications and their replies and resolutions without deleting history', () => {
    const rows = [
      note(
        'root',
        encodeBriefNote({ questionId: 'objective', text: 'Who uses it?' }),
      ),
      note('reply', encodeBriefNote({ parentId: 'root', text: 'Studio team' })),
      note(
        'resolve',
        encodeBriefNote({ resolves: 'root', text: 'Recorded in the brief' }),
      ),
    ]
    const [thread] = clarificationThreads(rows)
    expect(thread.text).toBe('Who uses it?')
    expect(thread.replies[0].text).toBe('Studio team')
    expect(thread.resolution?.text).toBe('Recorded in the brief')
    expect(rows).toHaveLength(3)
  })
  it('preserves old and malformed notes as readable general discussions', () => {
    expect(
      clarificationThreads([note('old', 'Old clarification')])[0].text,
    ).toBe('Old clarification')
    expect(
      decodeBriefNote(note('bad', 'LIGN_BRIEF_THREAD_V1\nnot json')).text,
    ).toContain('not json')
  })
  it('does not turn an optional agreement message into an unresolved question', () => {
    expect(
      clarificationThreads([
        note(
          'message',
          encodeBriefNote({ message: true, text: 'Please review by Friday' }),
        ),
      ]),
    ).toEqual([])
  })
})
