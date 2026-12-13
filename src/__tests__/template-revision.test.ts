import { describe, expect, it } from 'vitest'
import { currentRefs, revisedRef, templateId, templateVersion, unlearnedFields, writtenBefore } from '../template-revision.js'
import { readLearnFrom } from '../documents.js'
import { readFrontMatter } from '@formdown/core'

describe('template revisions', () => {
  it('reads a reference as its id and its revision', () => {
    expect([templateId('intake@2'), templateVersion('intake@2')]).toEqual(['intake', '2'])
    expect([templateId('a@b@3'), templateVersion('a@b@3')]).toEqual(['a@b', '3'])
    expect([templateId('bare'), templateVersion('bare')]).toEqual(['bare', ''])
  })

  it('reads a document of an earlier revision as the template of the same id, at its revision now', () => {
    const current = currentRefs([{ ref: 'intake@2' }, { ref: 'bug-report@1' }])
    expect(revisedRef('intake@1', current)).toBe('intake@2')
    expect(revisedRef('intake@2', current)).toBe('intake@2')
    expect(revisedRef('bug-report@1', current)).toBe('bug-report@1')
    // No template of that id: the document names none the vault has, as before.
    expect(revisedRef('gone@1', current)).toBe('gone@1')
  })

  it('takes the later revision when two template files share an id — numbers as numbers', () => {
    expect(currentRefs([{ ref: 'intake@10' }, { ref: 'intake@9' }]).get('intake')).toBe('intake@10')
    expect(currentRefs([{ ref: 'intake@9' }, { ref: 'intake@10' }]).get('intake')).toBe('intake@10')
    expect(currentRefs([{ ref: 'intake@2026-01' }, { ref: 'intake@2026-03' }]).get('intake')).toBe('intake@2026-03')
  })

  it('learns a field from the revision its template names — earlier revisions, and none, are not learned from', () => {
    expect([writtenBefore('intake@3', '4'), writtenBefore('intake@4', '4'), writtenBefore('intake@10', '4')]).toEqual([true, false, false])
    expect([writtenBefore('intake@9', '10'), writtenBefore('intake', '1'), writtenBefore('intake@2026-01', '2026-03')]).toEqual([true, true, true])
    expect(unlearnedFields('intake@3', { 담당: '4', 긴급: '2' })).toEqual(['담당'])
    expect(unlearnedFields('intake@3', undefined)).toEqual([])
  })

  it('reads lowline.learn-from for judgment fields only, as revisions', () => {
    expect(readLearnFrom({ lowline: { 'learn-from': { 담당: 4, 긴급: '2026a' } } }, ['담당', '긴급'])).toEqual({ learnFrom: { 담당: '4', 긴급: '2026a' }, problems: [] })
    expect(readLearnFrom({ lowline: { 'learn-from': { 요청: 2, 담당: '' } } }, ['담당'])).toEqual({
      problems: [{ kind: 'unknown-learn-from', name: '요청' }, { kind: 'invalid-learn-from', name: '담당' }],
    })
    expect(readLearnFrom({ lowline: { 'learn-from': [4] } }, ['담당'])).toEqual({ problems: [{ kind: 'invalid-learn-from', name: '' }] })
    expect(readLearnFrom({ lowline: {} }, ['담당'])).toEqual({ problems: [] })
  })
})

describe('learning a field from the next revision', () => {
  it('raises the template one revision and names the field under lowline.learn-from, keeping what else it says', async () => {
    const { learnFromNext } = await import('../learn-from.js')
    const source = '---\nid: fault\nversion: 3\nlowline:\n  suggest: [담당, 긴급]\n  learn-from: { 긴급: 2 }\n---\n@담당: [select options="설비1팀,설비2팀"]\n'
    const next = learnFromNext(source, '담당')!
    expect(next.version).toBe('4')
    expect(readLearnFrom(readFrontMatter(next.source)!.frontMatter.data, ['담당', '긴급']).learnFrom).toEqual({ 긴급: '2', 담당: '4' })
    expect(next.source).toContain('version: 4')
    expect(next.source).toContain('suggest:')
    expect(next.source).toContain('@담당: [select options="설비1팀,설비2팀"]')
    expect(learnFromNext('---\nid: fault\nversion: 2024a\n---\n', '담당')).toBeUndefined()
  })
})

