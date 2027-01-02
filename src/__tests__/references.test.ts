import { describe, expect, it } from 'vitest'
import type { DocumentSnapshot, TemplateSnapshot } from '../projection.js'
import { templateSnapshot } from '../projection.js'
import { asDrawn, documentNames, emptyReferenceNotes, namedEvidence, referenceTargetsOf, referenceChoices, referringDocuments, referringTable, knownDocuments, withKnownReferences, withReferenceNames } from '../references.js'

const field = (name: string, reference?: string) => ({ name, label: name, type: 'select', multiple: false, options: [], ...(reference ? { reference } : {}) })
const customer: TemplateSnapshot = { ref: 'customer@2', fields: [field('등급')], suggest: [], schema: {} }
const inquiry: TemplateSnapshot = { ref: 'inquiry@1', fields: [field('고객', 'customer'), field('상위', 'inquiry'), field('분류')], suggest: [], schema: {} }
const doc = (path: string, id: string, template: string): DocumentSnapshot => ({ path, id, template, values: {} })
const documents = [
  doc('문서/한빛상사.md', 'c-2', 'customer@2'),
  doc('문서/가나상회.md', 'c-1', 'customer@1'), // an earlier revision's document is the template's too
  doc('문서/문의 1.md', 'q-1', 'inquiry@1'),
  doc('문서/문의 2.md', 'q-2', 'inquiry@1'),
]
const names = new Map([['customer@2', '고객']])

describe('emptyReferenceNotes', () => {
  it('says, by a reference field with nothing to choose, which template has no document yet', () => {
    const none = [doc('문서/문의 1.md', 'q-1', 'inquiry@1')]
    const choices = referenceChoices(inquiry, [customer, inquiry], none, names, {}, 'q-1')
    expect(emptyReferenceNotes(inquiry, [customer, inquiry], names, choices)).toEqual({
      고객: { note: '고를 「고객」 문서가 아직 없습니다 — 아래에서 이름을 적어 바로 만드세요.' },
      상위: { note: '고를 「inquiry」 문서가 아직 없습니다 — 아래에서 이름을 적어 바로 만드세요.' },
    })
    expect(emptyReferenceNotes(inquiry, [customer, inquiry], names, referenceChoices(inquiry, [customer, inquiry], documents, names, {}))).toEqual({})
  })

  it('says nothing of a field pointing at a template the vault does not have — that is the template problem', () => {
    const lost: TemplateSnapshot = { ...inquiry, fields: [field('거래처', 'nowhere')] }
    expect(emptyReferenceNotes(lost, [lost], names, referenceChoices(lost, [lost], [], names, {}))).toEqual({})
  })
})

describe('referenceTargetsOf', () => {
  it('gives each reference field a template the vault has, in the form order, by the name it lists that template by', () => {
    const lost: TemplateSnapshot = { ...inquiry, fields: [...inquiry.fields, field('거래처', 'nowhere')] }
    expect(referenceTargetsOf(lost, [customer, lost], names)).toEqual([
      { field: '고객', label: '고객', target: 'customer', name: '고객' },
      { field: '상위', label: '상위', target: 'inquiry', name: 'inquiry' },
    ])
    expect(referenceTargetsOf(customer, [customer], names)).toEqual([])
  })

  it('finds a document made from a field again by the name typed, as a new file names it after its day', () => {
    const made = [...documents, doc('문서/2026-12-06-가나 상사.md', 'c-3', 'customer@2')]
    expect(documentNames(made).idOf('customer', '가나 상사')).toBe('c-3')
  })
})

describe('referenceChoices', () => {
  it("offers each reference field the documents of the template it names, by name, valued by their ids", () => {
    const choices = referenceChoices(inquiry, [customer, inquiry], documents, names, {}, 'q-1')
    expect(Object.keys(choices)).toEqual(['고객', '상위'])
    expect(choices['고객']).toEqual([
      { value: 'c-1', label: '가나상회' },
      { value: 'c-2', label: '한빛상사' },
    ])
    // A document does not name itself.
    expect(choices['상위']).toEqual([{ value: 'q-2', label: '문의 2' }])
  })

  it('keeps a value that names no document in the vault, shown as missing', () => {
    const choices = referenceChoices(inquiry, [customer, inquiry], documents, names, { 고객: '3f2a1b2c-9d8e-4f00-aaaa-000000000000' })
    expect(choices['고객'].at(-1)).toEqual({ value: '3f2a1b2c-9d8e-4f00-aaaa-000000000000', label: '없는 고객 (3f2a1b2c)' })
  })

  it('has none for a template without reference fields, or none at all', () => {
    expect(referenceChoices(customer, [customer], documents, names, {})).toEqual({})
    expect(referenceChoices(undefined, [customer], documents, names, {})).toEqual({})
  })
})

describe('withReferenceNames', () => {
  const table = {
    template: 'inquiry@1',
    columns: [{ name: '고객', type: 'select' }, { name: '분류', type: 'select' }],
    rows: [
      { path: '문서/문의 1.md', values: { 고객: 'c-2', 분류: 'c-2' } },
      { path: '문서/문의 2.md', values: { 고객: '3f2a1b2c-dead', 분류: null } },
      { path: '문서/문의 3.md', values: { 고객: null, 분류: null } },
    ],
  }

  it("shows a reference field's value as the document's name, a missing one as missing, and leaves other fields", () => {
    const shown = withReferenceNames(table, inquiry, [customer, inquiry], documents, names)
    expect(shown.rows.map((r) => [r.values['고객'], r.values['분류']])).toEqual([
      ['한빛상사', 'c-2'],
      ['없는 고객 (3f2a1b2c)', null],
      [null, null],
    ])
  })

  it('is the table itself for a template without reference fields', () => {
    expect(withReferenceNames(table, customer, [customer], documents, names)).toBe(table)
  })
})

describe('referringDocuments', () => {
  const naming = (path: string, id: string, template: string, values: Record<string, unknown>, modified: number): DocumentSnapshot => ({ path, id, template, values, modified })
  const all = [
    ...documents,
    naming('문서/문의 a.md', 'q-a', 'inquiry@1', { 고객: 'c-2' }, 1),
    naming('문서/문의 b.md', 'q-b', 'inquiry@1', { 고객: 'c-2' }, 3),
    naming('문서/문의 c.md', 'q-c', 'inquiry@1', { 고객: 'c-1' }, 2),
    naming('문서/문의 d.md', 'q-d', 'inquiry@1', { 분류: 'c-2' }, 4), // not a reference field
  ]

  it('lists the documents naming one, by template, the newest first', () => {
    expect(referringDocuments('c-2', 'customer', [customer, inquiry], all)).toEqual([
      {
        template: 'inquiry@1',
        fields: ['고객'],
        documents: [
          { path: '문서/문의 b.md', name: '문의 b', values: { 고객: 'c-2' } },
          { path: '문서/문의 a.md', name: '문의 a', values: { 고객: 'c-2' } },
        ],
      },
    ])
  })

  it('lists a template that can name it with none yet, so a first one can be added', () => {
    expect(referringDocuments('c-9', 'customer', [customer, inquiry], all)).toEqual([{ template: 'inquiry@1', fields: ['고객'], documents: [] }])
  })

  it('has no template when none can name it', () => {
    expect(referringDocuments('c-9', 'nothing', [customer, inquiry], all)).toEqual([])
  })
})

describe('referringTable', () => {
  const all = [
    ...documents,
    { path: '문서/문의 a.md', id: 'q-a', template: 'inquiry@1', values: { 고객: 'c-2', 상위: 'q-1', 분류: ['장비', '설치'] }, modified: 1 },
  ]

  it('shows each document by its name, then the fields but the one naming the document, another document by its name', () => {
    const [group] = referringDocuments('c-2', 'customer', [customer, inquiry], all)
    expect(referringTable(group, inquiry, [customer, inquiry], all, names)).toEqual({
      columns: [
        { key: '$path', label: '이름' },
        { key: '상위', label: '상위' },
        { key: '분류', label: '분류' },
      ],
      rows: [{ id: '문서/문의 a.md', cells: { $path: '문의 a', 상위: '문의 1', 분류: '장비, 설치' } }],
    })
  })
})

describe('namedEvidence', () => {
  it("shows a document-naming field's value as the document's name", () => {
    expect(namedEvidence('고객: c-2', inquiry, [customer, inquiry], documents, names)).toBe('고객: 한빛상사')
    expect(namedEvidence('고객: 3f2a1b2c-dead', inquiry, [customer, inquiry], documents, names)).toBe('고객: 없는 고객 (3f2a1b2c)')
  })

  it('leaves any other evidence as it is', () => {
    expect(namedEvidence('분류: c-2', inquiry, [customer, inquiry], documents, names)).toBe('분류: c-2')
    expect(namedEvidence('문서/문의 1.md', inquiry, [customer, inquiry], documents, names)).toBe('문서/문의 1.md')
  })
})

describe('referenceChoices with a template that says which fields describe its documents', () => {
  const text = (name: string, label = name) => ({ name, label, type: 'textarea', multiple: false, options: [] })
  const kind = (describe: string[]): TemplateSnapshot => ({ ref: 'kind@1', fields: [text('정의'), text('제외', '쓰지 않을 때')], suggest: [], describe, schema: {} })
  const record: TemplateSnapshot = { ref: 'record@1', fields: [field('분류', 'kind')], suggest: [], schema: {} }
  const kinds: DocumentSnapshot[] = [
    { path: '문서/01 가.md', id: 'k-1', template: 'kind@1', values: { 정의: '살아 있는 것', 제외: '가공한 것' } },
    { path: '문서/02 나.md', id: 'k-2', template: 'kind@1', values: { 정의: '  ' } },
  ]

  it('gives a choice what its one describing field says', () => {
    const choices = referenceChoices(record, [kind(['정의']), record], kinds, names, {})
    expect(choices['분류']).toEqual([{ value: 'k-1', label: '01 가', description: '살아 있는 것' }, { value: 'k-2', label: '02 나' }])
  })

  it('names each field when there are more, leaving out the blank ones', () => {
    const choices = referenceChoices(record, [kind(['정의', '제외']), record], kinds, names, {})
    expect(choices['분류'][0].description).toBe('정의: 살아 있는 것 · 쓰지 않을 때: 가공한 것')
    expect(choices['분류'][1]).toEqual({ value: 'k-2', label: '02 나' })
  })

  it('does not say again the name a document is called by, and keeps a short value that only happens to be in it', () => {
    const called = (정의: string, 제외: string): DocumentSnapshot[] => [{ path: '문서/01 가.md', id: 'k-1', template: 'kind@1', values: { 정의, 제외 } }]
    const of = (...values: [string, string]) => referenceChoices(record, [kind(['정의', '제외']), record], called(...values), names, {})['분류'][0].description
    expect(of('가', '가공한 것')).toBe('쓰지 않을 때: 가공한 것')
    expect(of('1', '가공한 것')).toBe('정의: 1 · 쓰지 않을 때: 가공한 것')
    expect(of('가', '')).toBeUndefined()
  })
})

describe('a reference field holding a text written before it named documents', () => {
  const known = (path: string, id: string, ...knownAs: string[]): DocumentSnapshot => ({ ...doc(path, id, 'customer@2'), knownAs })
  const held = [known('문서/가나상사.md', 'c-1', '가나상사', '㈜가나상사'), known('문서/한빛.md', 'c-2', '한빛', '중앙'), known('문서/중앙.md', 'c-3', '중앙')]
  const read = (value: unknown, documents = held) => withKnownReferences({ 고객: value, 분류: '가나상사' }, inquiry, knownDocuments(documents))

  it('is read as the one document known as that text, however it was written there', () => {
    expect(read('가나상사')).toEqual({ 고객: 'c-1', 분류: '가나상사' })
    expect(read(' ㈜가나상사 ')).toEqual({ 고객: 'c-1', 분류: '가나상사' })
    expect(read(1004, [known('문서/천사.md', 'c-4', '1004')])).toEqual({ 고객: 'c-4', 분류: '가나상사' })
  })

  it('is left as written when two documents, or none, are known as it', () => {
    const values = { 고객: '중앙' }
    expect(withKnownReferences(values, inquiry, knownDocuments(held))).toBe(values)
    expect(read('없는 곳')).toEqual({ 고객: '없는 곳', 분류: '가나상사' })
    // The same text in another template's document says nothing here.
    expect(read('가나상사', [{ ...held[0], template: 'supplier@1' }])).toEqual({ 고객: '가나상사', 분류: '가나상사' })
  })

  it('still names its document while a copy made outside the app holds the same id', () => {
    expect(read('가나상사', [...held, { ...held[0], path: '문서/가나상사 - 복사본.md' }]).고객).toBe('c-1')
  })

  it('is an id first: a document whose id another is known as is the one named', () => {
    expect(read('c-2', [...held, known('문서/새.md', 'c-9', 'c-2')]).고객).toBe('c-2')
  })

  it('is found again by that text when a person types or pastes it as a name, after the names documents have', () => {
    expect(documentNames(held).idOf('customer', '㈜가나상사')).toBe('c-1')
    expect(documentNames(held).idOf('customer', '중앙')).toBe('c-3') // a file has that name
  })
})

describe('asDrawn', () => {
  const now = templateSnapshot('---\nid: inquiry\nversion: 2\n---\n@고객 -> customer: [select]\n\n@내용: [text]')

  it('takes no document for a field the document still draws as text', () => {
    const drawn = asDrawn(now, '---\ntemplate: inquiry@1\n고객: 가나상사\n---\n@고객: [text]\n\n@내용: [text]')!
    expect(drawn.fields.map((f) => f.reference)).toEqual([undefined, undefined])
    expect(referenceChoices(drawn, [customer, now], documents, names, {})).toEqual({})
  })

  it('is the template itself when the document draws its references as they are', () => {
    expect(asDrawn(now, '@고객 -> customer: [select]')).toBe(now)
  })
})
