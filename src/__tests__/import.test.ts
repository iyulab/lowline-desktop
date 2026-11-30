import { describe, expect, it } from 'vitest'
import { cellValue, importFields, matchColumns, parseRecordDate, parseRecordDateTime, planImport, recordsFromReply, rowsFromRecords, textPieces } from '../import.js'
import { documentNames } from '../references.js'

const template = `---
id: bug-report
version: 1
---
# 버그 리포트

제목: ___@제목

@심각도: [select options="낮음,보통,높음"]

@재현_절차: [textarea rows=3]

@재현됨: [checkbox content="다시 해도 재현된다"]

@태그: [checkbox options="UI,저장,성능"]
`
const fields = importFields(template)
const field = (name: string) => fields.find((f) => f.name === name)!

describe('matchColumns', () => {
  it('matches headings to fields by label or name, loosely, each field once', () => {
    expect(matchColumns([' 제목 ', '재현 절차', '재현_절차', '담당자', ''], fields)).toEqual([
      { heading: ' 제목 ', field: '제목' },
      { heading: '재현 절차', field: '재현_절차' },
      { heading: '재현_절차' },
      { heading: '담당자' },
      { heading: '' },
    ])
  })
})

describe('cellValue', () => {
  it('reads check marks the ways spreadsheets write them', () => {
    expect(cellValue(field('재현됨'), '예')).toEqual({ value: true, fits: true })
    expect(cellValue(field('재현됨'), 'TRUE')).toEqual({ value: true, fits: true })
    expect(cellValue(field('재현됨'), 'x')).toEqual({ value: false, fits: true })
    expect(cellValue(field('재현됨'), '가끔')).toEqual({ value: '가끔', fits: false })
  })

  it('keeps an option the field does not offer, and says so', () => {
    expect(cellValue(field('심각도'), '높음')).toEqual({ value: '높음', fits: true })
    expect(cellValue(field('심각도'), '치명')).toEqual({ value: '치명', fits: false })
  })

  it('splits a list for a checkbox group', () => {
    expect(cellValue(field('태그'), 'UI, 저장')).toEqual({ value: ['UI', '저장'], fits: true })
    expect(cellValue(field('태그'), 'UI; 보안')).toEqual({ value: ['UI', '보안'], fits: false })
  })

  it('takes an option by the text shown for it, and keeps its value', () => {
    const [kind, kinds] = importFields('@분류: [select options="hw=하드웨어,sw=소프트웨어"]\n@분류들: [checkbox options="hw=하드웨어,sw=소프트웨어"]\n')
    expect(cellValue(kind, '하드웨어')).toEqual({ value: 'hw', fits: true })
    expect(cellValue(kind, 'sw')).toEqual({ value: 'sw', fits: true })
    expect(cellValue(kinds, '하드웨어, sw')).toEqual({ value: ['hw', 'sw'], fits: true })
  })

  it('fills nothing from an empty cell', () => {
    expect(cellValue(field('제목'), '  ')).toEqual({ fits: true })
  })

  it('keeps a day as the form writes one, so it reads as a day wherever the document is read', () => {
    const [day, at] = importFields('@접수일: [date]\n@방문: [datetime-local]\n')
    for (const written of ['2026-01-05', '2026/1/5', '2026. 1. 5.', '2026년 1월 5일', '2026-01-05 14:30']) {
      expect([written, cellValue(day, written)]).toEqual([written, { value: '2026-01-05', fits: true }])
    }
    expect(cellValue(day, '2026-02-30')).toEqual({ value: '2026-02-30', fits: false, reason: 'date' })
    expect(cellValue(day, '어제')).toEqual({ value: '어제', fits: false, reason: 'date' })
    // What follows the day that is not a time — a range, a note — is not cut away: the cell is kept and reported.
    expect(cellValue(day, '2026.1.5 ~ 2026.1.7')).toEqual({ value: '2026.1.5 ~ 2026.1.7', fits: false, reason: 'date' })
    expect(cellValue(day, '2026-01-05 취소됨')).toEqual({ value: '2026-01-05 취소됨', fits: false, reason: 'date' })
    expect(cellValue(at, '2026. 1. 5. 9:05')).toEqual({ value: '2026-01-05T09:05', fits: true })
    expect(cellValue(at, '2026-01-05T14:30:07')).toEqual({ value: '2026-01-05T14:30:07', fits: true })
    // A day alone is no day and time: it is kept as written and reported, not given a time it did not have.
    expect(cellValue(at, '2026-01-05')).toEqual({ value: '2026-01-05', fits: false, reason: 'date' })
    expect(cellValue(at, '2026-01-05 25:00')).toEqual({ value: '2026-01-05 25:00', fits: false, reason: 'date' })
  })
})

describe('planImport', () => {
  it('makes one document per row that fills a field, and reports what does not fit', () => {
    const plan = planImport(
      [
        ['제목', '심각도', '비고'],
        ['저장 후 멈춤', '높음', '무시되는 칸'],
        ['', '', '제목도 심각도도 없음'],
        ['느린 열기', '치명'],
      ],
      fields,
    )
    expect(plan.columns.map((c) => c.field)).toEqual(['제목', '심각도', undefined])
    expect(plan.documents.map((d) => d.values)).toEqual([
      { 제목: '저장 후 멈춤', 심각도: '높음' },
      { 제목: '느린 열기', 심각도: '치명' },
    ])
    // A column that is not on every record names none of them.
    expect(plan.columns[2].use).toBeUndefined()
    expect(plan.skipped).toBe(1)
    expect(plan.problems).toEqual([{ row: 4, field: '심각도', value: '치명' }])
  })

  it('has nothing to create from a heading row alone', () => {
    expect(planImport([['제목']], fields)).toMatchObject({ documents: [], skipped: 0 })
    expect(planImport([], fields).documents).toEqual([])
  })
})

describe("a field that refers to another template's documents", () => {
  const inquiry = importFields(`---
id: inquiry
version: 1
---
@고객 -> customer: [select]

@내용: [textarea]
`)
  const names = documentNames([
    { path: '문서/2026-10-01-가나상사.md', id: 'c-1', template: 'customer@1', values: {} },
    { path: '문서/한빛상사.md', id: 'c-2', template: 'customer@1', values: {} },
    // Named after a title holding what a file name cannot: the title still names it.
    { path: '문서/2026-10-01-A S 센터.md', id: 'c-5', template: 'customer@1', values: {} },
    // One name after two days: the name says neither.
    { path: '문서/2026-10-01-같은이름.md', id: 'c-3', template: 'customer@1', values: {} },
    { path: '문서/2026-10-02-같은이름.md', id: 'c-4', template: 'customer@1', values: {} },
    // Another template's document of the same name is not one of the field's.
    { path: '문서/2026-10-01-다라무역.md', id: 'q-9', template: 'inquiry@1', values: {} },
  ])

  it('knows which template it refers to', () => {
    expect(inquiry.find((f) => f.name === '고객')).toMatchObject({ reference: 'customer', options: [] })
    // A template id as templates are usually named.
    expect(importFields('@업소 -> food-business: [select]')).toMatchObject([{ name: '업소', reference: 'food-business' }])
  })

  it("holds the id of the document a cell names — by its file name, or by the title the app named it by — or keeps an id it already holds", () => {
    const plan = planImport(
      [
        ['고객', '내용'],
        ['가나상사', '배송 문의'],
        ['2026-10-01-가나상사', '반품 문의'],
        ['한빛상사', '견적 요청'],
        ['c-2', '재견적'],
        ['A/S 센터', '수리 요청'],
      ],
      inquiry,
      undefined,
      names,
    )
    expect(plan.documents.map((d) => d.values['고객'])).toEqual(['c-1', 'c-1', 'c-2', 'c-2', 'c-5'])
    expect(plan.problems).toEqual([])
  })

  it('keeps a name that is no one document of that template as written, and says why it does not fit', () => {
    const plan = planImport([['고객'], ['없는회사'], ['같은이름'], ['다라무역']], inquiry, undefined, names)
    expect(plan.documents.map((d) => d.values['고객'])).toEqual(['없는회사', '같은이름', '다라무역'])
    expect(plan.problems).toEqual([
      { row: 2, field: '고객', value: '없는회사', reason: 'reference' },
      { row: 3, field: '고객', value: '같은이름', reason: 'reference' },
      { row: 4, field: '고객', value: '다라무역', reason: 'reference' },
    ])
    // Without the vault's documents nothing can be named: every cell is kept and said.
    expect(planImport([['고객'], ['가나상사']], inquiry).problems).toEqual([{ row: 2, field: '고객', value: '가나상사', reason: 'reference' }])
  })
})

describe('keeping who the imported records were', () => {
  const rows = [
    ['번호', '접수일', '제목', '심각도'],
    ['C-1001', '2026-01-15', '저장 후 멈춤', '높음'],
    ['C-1002', '2026.01.16', '저장 후 멈춤', '보통'],
    ['C-1003', '2026년 2월 3일', '느린 열기', '낮음'],
  ]

  it('takes a column of dates as when each record was made, and a column of unique codes as its name', () => {
    const plan = planImport(rows, fields)
    expect(plan.columns.map((c) => [c.heading, c.field, c.use])).toEqual([
      ['번호', undefined, 'name'],
      ['접수일', undefined, 'date'],
      ['제목', '제목', undefined],
      ['심각도', '심각도', undefined],
    ])
    expect(plan.documents.map((d) => [d.name, d.date && [d.date.getFullYear(), d.date.getMonth() + 1, d.date.getDate()]])).toEqual([
      ['C-1001', [2026, 1, 15]],
      ['C-1002', [2026, 1, 16]],
      ['C-1003', [2026, 2, 3]],
    ])
  })

  it('follows the uses the person chose instead', () => {
    const plan = planImport(rows, fields, [undefined, undefined, undefined, undefined])
    expect(plan.columns.map((c) => c.use)).toEqual([undefined, undefined, undefined, undefined])
    expect(plan.documents.every((d) => d.name === undefined && d.date === undefined)).toBe(true)
  })

  it('reports a date it cannot read, and makes that record today', () => {
    const plan = planImport([['접수일', '제목'], ['2026-01-15', 'a'], ['어제', 'b']], fields, ['date', undefined])
    expect(plan.documents[1].date).toBeUndefined()
    expect(plan.problems).toEqual([{ row: 3, field: '접수일', value: '어제', reason: 'date' }])
  })

  it('does not take a column for dates when any of its values is not one', () => {
    expect(planImport([['접수일', '제목'], ['2026-01-15', 'a'], ['어제', 'b']], fields).columns[0].use).toBeUndefined()
  })

  it('reads the ways a spreadsheet writes a day, and nothing that is not a real one', () => {
    const day = (text: string) => {
      const d = parseRecordDate(text)
      return d && [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    }
    expect(day('2026-01-15')).toEqual([2026, 1, 15])
    expect(day('2026/1/5 14:30')).toEqual([2026, 1, 5])
    expect(day('2026. 1. 5.')).toEqual([2026, 1, 5])
    expect(day('2026년 1월 5일')).toEqual([2026, 1, 5])
    expect(day('2026-02-30')).toBeUndefined()
    expect(day('C-1001')).toBeUndefined()
    expect(day('')).toBeUndefined()
    expect(parseRecordDateTime('2026/1/5 14:30')).toBe('2026-01-05T14:30')
    expect(parseRecordDateTime('2026-01-05 오후')).toBeUndefined()
  })

  it('reports a cell of a date field that is no day, as the preview shows it, and keeps it as written', () => {
    const plan = planImport([['제목', '접수일'], ['a', '2026. 1. 15.'], ['b', '지난주']], importFields('@제목: [text]\n@접수일: [date]\n'))
    expect(plan.documents.map((d) => d.values['접수일'])).toEqual(['2026-01-15', '지난주'])
    expect(plan.problems).toEqual([{ row: 3, field: '접수일', value: '지난주', reason: 'date' }])
  })
})

describe('records a model read out of text', () => {
  it('are the JSON array in its reply — in its last block, or bare — and nothing else', () => {
    const fence = '```'
    expect(recordsFromReply(`읽었습니다.
${fence}json
[{"제목": "A"}]
${fence}`)).toEqual([{ 제목: 'A' }])
    expect(recordsFromReply('[{"제목": "A"}, {"제목": "B"}]')).toEqual([{ 제목: 'A' }, { 제목: 'B' }])
    expect(recordsFromReply(`${fence}json
[]
${fence}`)).toEqual([])
    expect(recordsFromReply('기록이 없습니다.')).toBeNull()
    expect(recordsFromReply('[1, 2]')).toBeNull()
    expect(recordsFromReply(`${fence}json
[{"제목": "A",}]
${fence}`)).toBeNull()
  })

  it('become rows planned as pasted rows are: a field by its name or label, a list as its items, a yes as 예', () => {
    const rows = rowsFromRecords(
      [
        { 제목: '저장이 멈춤', 심각도: '높음', 재현됨: true, 태그: ['저장', '성능'], 없는칸: 'x' },
        { '재현 절차': '1. 연다', 심각도: '아주 높음' },
      ],
      fields,
    )
    expect(rows).toEqual([
      ['제목', '심각도', '재현_절차', '재현됨', '태그'],
      ['저장이 멈춤', '높음', '', '예', '저장, 성능'],
      ['', '아주 높음', '1. 연다', '', ''],
    ])
    const plan = planImport(rows, fields, rows[0].map(() => undefined))
    expect(plan.documents.map((d) => d.values)).toEqual([
      { 제목: '저장이 멈춤', 심각도: '높음', 재현됨: true, 태그: ['저장', '성능'] },
      { 심각도: '아주 높음', 재현_절차: '1. 연다' },
    ])
    expect(plan.problems).toEqual([{ row: 3, field: '심각도', value: '아주 높음' }]) // not one of its choices: shown
  })
})

describe('text cut into pieces for a model to read one at a time', () => {
  it('keeps a mail or a note whole, joining short ones up to the size', () => {
    expect(textPieces('가나다\n라마\n\n바사아\n\n\n자차', 12)).toEqual(['가나다\n라마\n바사아', '자차'])
  })

  it('cuts a paragraph longer than the size at its line ends, never inside a line', () => {
    const long = ['첫째 줄입니다', '둘째 줄입니다', '아주 긴 셋째 줄은 크기보다 길어도 자르지 않습니다'].join('\n')
    expect(textPieces(long, 16)).toEqual(['첫째 줄입니다\n둘째 줄입니다', '아주 긴 셋째 줄은 크기보다 길어도 자르지 않습니다'])
    expect(textPieces('  \n\n ', 10)).toEqual([])
  })
})
