import { describe, expect, it } from 'vitest'
import { addKnownAs, documentFrontMatter, namedValues, newDocument } from '../documents.js'
import { asReference, baseId, calledDocuments, canMerge, entriesOf, isIdFor, linkableFields, mergeEntries, promotedTemplate, repeatedFields, documentsSpelled, linkEntry, spelledAlike, spelledThere, spelling, splitEntry, templateIdFor } from '../promotion.js'
import { documentSnapshot, templateSnapshot, type DocumentSnapshot } from '../projection.js'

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

describe('linkableFields', () => {
  const customer = (name: string, more: Partial<DocumentSnapshot> = {}): DocumentSnapshot => ({ path: `문서/${name}.md`, id: `c-${name}`, template: 'customer@1', values: {}, ...more })
  const bases = [{ id: 'customer', name: '고객' }]
  const there = ['가', '나', '다', '라'].map((n) => customer(n))

  it('finds a text field once five different values call documents of a template fields name, by name or by what they are known as', () => {
    const fifth = customer('마바건설', { knownAs: ['마바'] })
    const visits = written(['가', '나', '다', '라', '마바', '마바', '새 고객'])
    const [found] = linkableFields(visit, [...there, fifth, ...visits], bases)
    expect(found).toMatchObject({ field: '고객', base: bases[0], called: { values: 5, documents: 6 } })
    expect(found.values).toHaveLength(6)
    expect(linkableFields(visit, [...there, ...visits], bases)).toEqual([]) // four
    expect(linkableFields(visit, [...there, fifth, ...visits], [])).toEqual([]) // no field names the template
  })

  it('wants them in a fifth of the documents that fill the field in', () => {
    const five = [...there, customer('마')]
    const visits = (others: number) => written(['가', '나', '다', '라', '마', '', ...Array.from({ length: others }, (_, i) => `다른 ${i}`)])
    expect(linkableFields(visit, [...five, ...visits(20)], bases)).toHaveLength(1)
    expect(linkableFields(visit, [...five, ...visits(21)], bases)).toEqual([])
  })

  it('takes the template most documents call, and never its own', () => {
    const five = [...there, customer('마')]
    const items = [...five.slice(0, 5).map((d) => ({ ...d, template: 'item@1' })), customer('바', { template: 'item@1' })]
    const visits = written(['가', '나', '다', '라', '마', '바'])
    expect(linkableFields(visit, [...five, ...items, ...visits], [...bases, { id: 'item', name: '품목' }])[0].base.id).toBe('item')
    const own = ['가', '나', '다', '라', '마'].map((n, i) => ({ path: `문서/${n}.md`, id: `v-${i}`, template: 'visit@1', values: { 고객: n } }))
    expect(linkableFields(visit, own, [{ id: 'visit', name: '상담' }])).toEqual([])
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

  it('points out values spelled the same, for a person to put together', () => {
    const same = (...texts: string[]) => new Set(texts.map(spelling)).size === 1
    expect(same('가나상사', '㈜가나상사', '(주) 가나상사', '가나 상사', '주식회사 가나상사', '가나상사 주식회사')).toBe(true)
    expect(same("Wendy's Foods, Inc.", 'WENDYS FOODS', 'Wendy’s Foods Co., Ltd.')).toBe(true)
    // What tells two things apart is not spelling.
    for (const [a, b] of [['1-2동', '12동'], ['2호점', '3호점'], ['A+', 'A'], ['가게 #1', '가게 1'], ['주유소', '소'], ['Co', 'Inc']]) expect([a, b, same(a, b)]).toEqual([a, b, false])

    const entries = entriesOf(values)
    expect([...spelledAlike(entries)]).toEqual([[entries[0], [entries[2]]]])
    expect(spelledAlike(mergeEntries(entries, new Set([entries[0], entries[2]]))).size).toBe(0)
    expect(spelledAlike([{ ...entries[0], out: true }, ...entries.slice(1)]).size).toBe(0)
    expect(spelledAlike(entries.map((e, i) => ({ ...e, document: `c-${i}` }))).size).toBe(0)
  })

  it('points out the document there that a value is spelled as though none calls it, and links them', () => {
    const doc = (path: string, id: string, knownAs?: string[], template = '고객@1'): DocumentSnapshot => ({ path: `문서/${path}.md`, id, template, values: {}, ...(knownAs ? { knownAs } : {}) })
    const documents = [doc('2026-12-01-가나상사', 'c-1'), doc('DR', 'c-2', ['(주)다라물산']), doc('없 음', 'm-1', undefined, '메모@1')]
    const find = documentsSpelled(documents, '고객')
    const entries = entriesOf([{ text: '㈜가나상사', documents: 3 }, { text: 'DR', documents: 2 }, { text: '다라물산', documents: 1 }, { text: '없음', documents: 1 }], '고객', calledDocuments(documents))
    const there = spelledThere(entries, find)
    expect([...there]).toEqual([[entries[0], { id: 'c-1', name: '가나상사' }], [entries[2], { id: 'c-2', name: 'DR' }]])

    const linked = linkEntry(entries, entries[0], there.get(entries[0])!)
    expect(linked[0]).toMatchObject({ texts: [{ text: '㈜가나상사' }], document: 'c-1', named: '가나상사' })
    expect(linked[0].made).toBeUndefined()
    expect(splitEntry(linked, linked[0])).toEqual(entries)
    // One the list has already: put with it, not a second entry of the same document.
    expect(linkEntry(entries, entries[2], there.get(entries[2])!).map((e) => e.texts.map((t) => t.text))).toEqual([['㈜가나상사'], ['DR', '다라물산'], ['없음']])

    // Two values spelled the same are put together first; two documents spelled the same are neither.
    const two = entriesOf([{ text: '㈜가나상사', documents: 1 }, { text: '가나 상사', documents: 1 }])
    expect(spelledThere(two, find).size).toBe(0)
    expect(spelledThere(mergeEntries(two, new Set(two)), find).size).toBe(1)
    expect(documentsSpelled([...documents, doc('가나 상사', 'c-3')], '고객')('㈜가나상사')).toBeUndefined()
  })

  it('does not make again what a stopped run made, as it was put together then', () => {
    const source = '---\nid: 고객\nversion: 1\n---\n@이름: [text]'
    const made = newDocument(source, namedValues(source, '가나상사'), 'c-1', {}, ['가나상사', '㈜가나상사'])
    expect(documentFrontMatter(made)).toMatchObject({ id: 'c-1', values: { 이름: '가나상사' }, knownAs: ['가나상사', '㈜가나상사'] })
    const entries = entriesOf(values, '고객', calledDocuments([documentSnapshot('문서/가나상사.md', made)!]))
    expect(entries.map((e) => [e.texts.map((t) => t.text).join('+'), !!e.made])).toEqual([['가나상사+㈜가나상사', true], ['다라물산', false], ['없음', false]])
  })
  it('puts a text with a document there, to be told of it, and never two such documents together', () => {
    const doc = (name: string, knownAs?: string[]): DocumentSnapshot => ({ path: `문서/${name}.md`, id: `c-${name}`, template: '고객@1', values: {}, ...(knownAs ? { knownAs } : {}) })
    const entries = entriesOf(values, '고객', calledDocuments([doc('가나상사'), doc('다라', ['다라물산'])]))
    expect(entries.map((e) => [e.document, e.made])).toEqual([['c-가나상사', false], ['c-다라', true], [undefined, undefined], [undefined, undefined]])
    expect(canMerge([entries[0], entries[1]])).toBe(false)
    expect(mergeEntries(entries, new Set([entries[0], entries[1]]))).toEqual(entries)
    // The document there is the one, wherever it is in the list, and has something to be told again.
    const merged = mergeEntries([...entries].reverse(), new Set([entries[1], entries[2]]))
    const into = merged.find((e) => e.parts)!
    expect(into).toMatchObject({ document: 'c-다라', texts: [{ text: '다라물산' }, { text: '㈜가나상사' }] })
    expect(into.made).toBeFalsy()
    expect(splitEntry(merged, into)).toContain(entries[1])
  })

  it('finds the document of an id, as a field that named documents before holds', () => {
    const called = calledDocuments([{ path: '문서/가나상사.md', id: 'c-1', template: '고객@1', values: {} }])
    expect([called('고객', 'c-1'), called('고객', '가나상사'), called('품목', 'c-1')]).toEqual([{ id: 'c-1', known: true }, { id: 'c-1', known: false }, undefined])
  })

  it('adds to what a document is known as, leaving the rest of its file', () => {
    const source = '---\ntemplate: 고객@1\nlowline:\n  id: c-1\n  known-as: 가나\n이름: 가나상사 # 본점\n---\n본문\n'
    const added = addKnownAs(source, ['가나', '㈜가나상사'])
    expect(documentFrontMatter(added)).toMatchObject({ id: 'c-1', knownAs: ['가나', '㈜가나상사'], values: { 이름: '가나상사' } })
    expect(added).toContain('이름: 가나상사 # 본점\n---\n본문\n')
    expect(addKnownAs(source, ['가나'])).toBe(source)
    expect(documentFrontMatter(addKnownAs('---\ntemplate: 고객@1\n---\n', ['가나'])).knownAs).toEqual(['가나'])
  })
})
