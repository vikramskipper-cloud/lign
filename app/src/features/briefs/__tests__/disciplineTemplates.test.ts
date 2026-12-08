import { describe, expect, it } from 'vitest'
import { BRIEF_TEMPLATES, newBriefDocument, setBriefTemplate } from '../model'
import { requirementExamples } from '../requirementExamples'

describe('building and site disciplines', () => {
  it.each([
    ['interiors', 'interiors_spaces'],
    ['architecture', 'architecture_site'],
    ['structures', 'structures_basis'],
    ['landscaping', 'landscaping_site'],
    ['construction', 'construction_sequence'],
    ['building_services', 'mep_existing'],
  ])('seeds %s questions and provides a checkable requirement example', (discipline, question) => {
    const document = newBriefDocument([discipline])
    expect(document.disciplines).toEqual([discipline])
    expect(document.fields.map((field) => field.id)).toContain(question)
    expect(document.items).toEqual([])
    expect(requirementExamples(document.disciplines)[0]?.check).toBeTruthy()
  })

  it('preserves earlier answers when updating templates or removing a discipline', () => {
    const document = newBriefDocument(['architecture'])
    const oldQuestion = { id: 'fashion_collection', label: 'Collection', help: '', answer: 'Existing answer' }
    document.disciplines.push('fashion', 'furniture', 'product')
    document.fields.push(oldQuestion)
    const structures = BRIEF_TEMPLATES.find((template) => template.id === 'structures')!
    const expanded = setBriefTemplate(document, structures, true)
    expect(expanded.disciplines).toEqual(['architecture', 'structures'])
    expect(expanded.fields).toContain(oldQuestion)
    expect(setBriefTemplate(expanded, structures, true).fields).toEqual(expanded.fields)
    expect(setBriefTemplate(expanded, structures, false).fields).toEqual(expanded.fields)
    expect(newBriefDocument(['fashion']).disciplines).toEqual([])
  })
})
