import { describe, expect, it } from 'vitest'
import { documentFrontMatter, namedValues, newDocument } from '../documents.js'
import { asReference, baseId, entriesOf, isIdFor, mergeEntries, promotedTemplate, repeatedFields, splitEntry, templateIdFor } from '../promotion.js'
import { documentSnapshot, templateSnapshot, type DocumentSnapshot } from '../projection.js'
import { knownDocuments } from '../references.js'

const template = (body: string, version = 1) => `---\nid: visit\nversion: ${version}\n---\n${body}`
const visit = template('# 상담\n\n@고객: [text required]\n\n@내용: [textarea]\n')
const written = (customers: readonly unknown[], field = '고객'): DocumentSnapshot[] =>
  customers.map((c, i) => ({ path: `문서/${i}.md`, id: `v-${i}`, template: 'visit@1', values: { [field]: c } }))
/** `different` values, the first three in three documents each. */
const coming = (different: number) => Array.from({ length: different }, (_, i) => Array<string>(i < 3 ? 3 : 1).fill(`고객 ${i}`)).flat()

describe('repeatedFields', () => {
  it('finds a text field once three values are each in three documents and it holds twenty different ones', () => {
    const [found] = repeatedFields(visit, written([...coming(20), ' 고객 0 ', '', null, 1004]))
    expect(found).toMatchObject({ field: '고객', label: '고객' })
    expect(found.values).toHaveLength(21)
    expect(found.values[0]).toEqual({ text: '고객 0', documents: 4 })
    expect(repeatedFields(visit, written(coming(19)))).toEqual([]) // few enough to be choices
    expect(repeatedFields(visit, written([...coming(20).filter((c) => c !== '고객 2'), '고객 2', '고객 2']))).toEqual([]) // two come back
  })

  it("counts documents of every revision, and no other template's", () => {
    const documents = written(coming(20)).map((d, i) => ({ ...d, template: i % 2 ? 'visit@1' : 'visit@2' }))
    expect(repeatedFields(visit, documents)).toHaveLength(1)
    expect(repeatedFields(visit, documents.map((d) => ({ ...d, template: 'other@1' })))).toEqual([])
  })

  it.each([
    ['a judgment field', '@고객: [text suggest:role=judged]'],
    ['a longer text', '@고객: [textarea]'],
    ['a field that names documents already', '@고객 -> customer: [select]'],
    ["a field another's condition compares with a value", '@고객: [text]\n\n@할인: [text visible-if="고객=고객 1"]'],
    ['a field inside a sentence, where a reference cannot be', '오늘 ___@고객 님을 만났습니다'],
  ])('leaves alone %s', (_, body) => {
    expect(repeatedFields(template(body), written(coming(20)))).toEqual([])
  })
})

describe('asReference', () => {
  const field = (source: string | undefined) => templateSnapshot(source!).fields[0]

  it('keeps the label, whether it is required and what is said of suggestions, and nothing about typing', () => {
    const source = asReference(template('@고객(거래 고객): [text required maxlength=40 placeholder="이름" suggest:evidence=false]\n\n@내용: [text]'), '고객', '고객')!
    expect(source).toBe(template('@고객(거래 고객) -> 고객: [select required suggest:evidence=false]\n\n@내용: [text]'))
  })

  it('makes a field alone on its line after its label a block field with that label', () => {
    const source = asReference(template('# 상담\r\n\r\n거래 고객: ___@고객\r\n\r\n내용: ___@내용\r\n'), '고객', '고객')!
    expect(source).toBe(template('# 상담\r\n\r\n@고객(거래 고객) -> 고객: [select]\r\n\r\n내용: ___@내용\r\n'))
    expect(field(source)).toMatchObject({ name: '고객', label: '거래 고객', type: 'select', reference: '고객' })
  })

  it('does not touch a field sharing its line, a name used twice or one that is not there', () => {
    for (const body of ['이름: ___@고객 전화: ___@전화', '| ___@고객 |', '@고객: [text]\n\n@고객: [text]', '@내용: [text]'])
      expect(asReference(template(body), '고객', '고객'), body).toBeUndefined()
  })
})

describe('promotedTemplate', () => {
  it('is the next revision, as documents hold the field — or the same one when the revision is not a number', () => {
    expect(templateSnapshot(promotedTemplate(visit, '고객', '고객', written(['가']))!).ref).toBe('visit@2')
    expect(templateSnapshot(promotedTemplate(visit.replace('version: 1', 'version: 2024a'), '고객', '고객', written(['가']))!).ref).toBe('visit@2024a')
  })
})

describe('the id of a template a person names', () => {
  it('is one a field can refer to, and free', () => {
    for (const [name, id] of [['고객', '고객'], [' 거래 고객 ', '거래-고객'], ['A/S 센터(본점)', 'A-S-센터-본점'], ['2층 매장', '층-매장'], ['@@', 'reference']]) {
      expect(baseId(name)).toBe(id)
      expect(templateSnapshot(asReference(visit, '고객', id)!).fields[0].reference).toBe(id)
    }
    expect(templateIdFor('고객', new Set(['고객', '고객-2']))).toBe('고객-3')
    expect(['고객', '고객-3', '고객-본점', '고객사'].filter((id) => isIdFor(id, '고객'))).toEqual(['고객', '고객-3'])
  })
})

describe('the documents to make', () => {
  const values = ['가나상사', '다라물산', '㈜가나상사', '없음'].map((text, i) => ({ text, documents: 9 - i }))

  it('puts values a person says are the same in one document, and takes them apart again', () => {
    const entries = entriesOf(values)
    const merged = mergeEntries(entries, new Set([entries[2], entries[0]]))
    expect(merged.map((e) => e.texts.map((t) => t.text))).toEqual([['가나상사', '㈜가나상사'], ['다라물산'], ['없음']])
    expect(splitEntry(merged, merged[0]).map((e) => e.texts[0].text)).toEqual(['가나상사', '㈜가나상사', '다라물산', '없음'])
  })

  it('does not make again what a stopped run made, as it was put together then', () => {
    const source = '---\nid: 고객\nversion: 1\n---\n@이름: [text]'
    const made = newDocument(source, namedValues(source, '가나상사'), 'c-1', {}, ['가나상사', '㈜가나상사'])
    expect(documentFrontMatter(made)).toMatchObject({ id: 'c-1', values: { 이름: '가나상사' }, knownAs: ['가나상사', '㈜가나상사'] })
    const entries = entriesOf(values, '고객', knownDocuments([documentSnapshot('문서/가나상사.md', made)!]))
    expect(entries.map((e) => [e.texts.map((t) => t.text).join('+'), !!e.made])).toEqual([['가나상사+㈜가나상사', true], ['다라물산', false], ['없음', false]])
  })
})
