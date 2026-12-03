import { describe, expect, it } from 'vitest'
import { namedDocuments, planChecked, planWords, type ReadPlan } from '../chat-query.ts'
import { countColumns, referringTemplates, templateSnapshot } from '../projection.ts'
import { documentNames } from '../references.ts'
import { strings } from '../strings.ts'

const fields = templateSnapshot(`---
id: visit
version: 1
---
@원인: [select options="부품,설정,사용자"]
@방문일(방문한 날): [date]
@지역: [text]
@접수(접수 시각): [datetime-local]
`).fields

describe('what a plan counts, in words', () => {
  it('says which documents, by what, and how many — fields by their labels, a range as one', () => {
    const plan = {
      groupBy: ['원인'],
      filters: [
        { column: '방문일', op: 'atLeast' as const, value: '2026-09-01' },
        { column: '지역', op: 'contains' as const, value: '서울' },
        { column: '방문일', op: 'atMost' as const, value: '2026-09-30' },
      ],
      top: 3,
    }
    expect(planWords(plan, fields)).toBe('방문한 날 2026-09-01 ~ 2026-09-30 · 지역에 「서울」 포함 · 원인별 · 많은 것 3개')
    expect(planWords({ groupBy: [], filters: [] }, fields)).toBe('모든 기록')
    expect(planWords({ groupBy: ['지역'], filters: [{ column: '원인', op: 'empty', value: '' }, { column: '방문일', op: 'atMost', value: '2026-09-30' }] }, fields)).toBe(
      '원인 비어 있음 · 방문한 날 2026-09-30까지 · 지역별',
    )
  })
})

describe('the columns a question counts by, through a reference', () => {
  const customer = templateSnapshot(`---
id: customer
version: 2
---
@이름: [text]
@지역: [select options="서울,부산"]
@담당자 -> staff: [select]
`)
  const inquiry = templateSnapshot(`---
id: inquiry
version: 1
---
@고객 -> customer: [select]
@담당: [select options="장비,인사"]
@접수일: [date]
`)
  const columns = countColumns(inquiry, [customer, inquiry])

  it("counts by the fields of the documents a field refers to, one step: the other template's own references are not followed", () => {
    expect(columns.filter((c) => c.via).map((c) => [c.name, c.label, c.type, c.options])).toEqual([
      ['고객.이름', '고객.이름', 'text', []],
      ['고객.지역', '고객.지역', 'select', ['서울', '부산']],
    ])
    expect(countColumns(inquiry, [inquiry]).filter((c) => c.via)).toEqual([]) // a template the vault does not have
  })

})

describe('namedDocuments — a document a plan names, as the vault the app read knows it', () => {
  const columns = countColumns(
    templateSnapshot(`---
id: inquiry
version: 1
---
@고객 -> customer: [select]
@담당: [select options="장비,인사"]
`),
    [],
  )
  const names = documentNames([
    { path: '문서/가나상사.md', id: 'c-1', template: 'customer@2', values: {} },
    // A document the app named after its day is named without it too.
    { path: '문서/2026-10-01-마바산업.md', id: 'c-5', template: 'customer@2', values: {} },
    // Two of one name in one template: the name says neither.
    { path: '서식2/같은이름.md', id: 'c-3', template: 'customer@2', values: {} },
    { path: '서식3/같은이름.md', id: 'c-4', template: 'customer@2', values: {} },
  ])
  const asked = (value: string, op: 'equal' | 'contains' = 'equal') => ({ groupBy: ['담당'], filters: [{ column: '고객', op, value }], top: 2 })

  it('keeps a document named in the field that refers to it as its id, and says it by its name', () => {
    const plan = namedDocuments(asked('가나상사'), columns, names)
    expect(plan).toEqual({ groupBy: ['담당'], filters: [{ column: '고객', op: 'equal', value: 'c-1' }], top: 2 })
    expect(planWords({ ...plan, groupBy: [], top: undefined }, columns, names)).toBe(strings.queryEqual('고객', '가나상사'))
    expect(namedDocuments(asked('마바산업'), columns, names).filters[0].value).toBe('c-5')
  })

  it('keeps a name no document has, or two have, as said — and leaves other conditions and fields alone', () => {
    for (const said of ['없는회사', '같은이름']) expect(namedDocuments(asked(said), columns, names)).toEqual(asked(said))
    expect(namedDocuments(asked('가나상사', 'contains'), columns, names)).toEqual(asked('가나상사', 'contains'))
    const other = { groupBy: [], filters: [{ column: '담당', op: 'equal' as const, value: '가나상사' }] }
    expect(namedDocuments(other, columns, names)).toEqual(other)
  })
})

describe('the documents that refer to the ones asked about', () => {
  const customer = templateSnapshot(`---
id: customer
version: 1
---
@이름: [text]
@지역: [select options="서울,부산"]
`)
  const inquiry = templateSnapshot(`---
id: inquiry
version: 1
---
@고객 -> customer: [select]
@분류: [select options="배송,반품"]
`)
  const other = templateSnapshot(`---
id: memo
version: 1
---
@상위 -> memo: [select]
@글: [text]
`)
  const referring = referringTemplates(customer, [customer, inquiry, other]).map(({ template, via }) => ({
    ref: template.ref,
    name: '문의',
    via,
    columns: countColumns(template, [customer, inquiry]),
  }))

  it('are the other templates whose fields name them, one document each, with those fields', () => {
    expect(referringTemplates(customer, [customer, inquiry, other]).map((r) => [r.template.ref, r.via])).toEqual([['inquiry@1', ['고객']]])
    // A template's documents naming its own are not another template's.
    expect(referringTemplates(other, [customer, inquiry, other])).toEqual([])
  })


  it('says the template it counted', () => {
    const plan = { groupBy: ['고객'], filters: [{ column: '분류', op: 'equal' as const, value: '반품' }], top: 3, of: 'inquiry@1' }
    expect(planWords(plan, referring[0].columns, undefined, '문의')).toBe(
      [strings.queryOf('문의'), strings.queryEqual('분류', '반품'), strings.queryBy(['고객']), strings.queryTop(3)].join(' · '),
    )
    expect(planWords({ groupBy: ['고객'], filters: [], of: 'inquiry@1' }, referring[0].columns, undefined, '문의')).toBe(
      [strings.queryAllOf('문의'), strings.queryBy(['고객'])].join(' · '),
    )
  })
})

describe('what a sum says', () => {
  const item = templateSnapshot(`---
id: item
version: 1
---
@청구서 -> request: [select]
@품명: [text]
@수량: [number]
@단가: [number]
@금액: [number compute="수량 * 단가"]
`)

  it('says what it adds up, and that the largest sums come first', () => {
    expect(planWords({ groupBy: ['청구서'], filters: [], sum: '금액', top: 3 }, item.fields)).toBe(
      [strings.queryAll, strings.queryBy(['청구서']), strings.querySumOf('금액'), strings.queryTopSum(3)].join(' · '),
    )
  })
})

describe('planChecked — a "no such template" answer is checked against a vault read anew', () => {
  const unknown: ReadPlan = { problem: 'unknown-template', template: '문의' }
  const planned: ReadPlan = { plan: { groupBy: ['고객'], filters: [] } }

  it('plans from a read made after the question went out when the first read did not have the template', async () => {
    let fresh = 0
    const { read, basis } = await planChecked(
      'stale',
      async (b) => (b === 'stale' ? unknown : planned),
      async () => {
        fresh++
        return 'fresh'
      },
    )
    expect(fresh).toBe(1)
    expect(read).toEqual(planned)
    expect(basis).toBe('fresh')
  })

  it('still says there is no such template when the vault read anew has none either', async () => {
    let fresh = 0
    const { read, basis } = await planChecked(
      'stale',
      async () => unknown,
      async () => {
        fresh++
        return 'fresh'
      },
    )
    expect(fresh).toBe(1)
    expect(read).toEqual(unknown)
    expect(basis).toBe('fresh')
  })

  it('reads the vault again only for that answer', async () => {
    for (const first of [planned, { unanswerable: '모름' }, { problem: 'no-plan' }, { problem: 'unknown-field', field: 'x' }, { problem: 'bad-filter', field: 'x' }] as ReadPlan[]) {
      let fresh = 0
      const { read, basis } = await planChecked(
        'first',
        async () => first,
        async () => {
          fresh++
          return 'fresh'
        },
      )
      expect(fresh).toBe(0)
      expect(read).toBe(first)
      expect(basis).toBe('first')
    }
  })
})
