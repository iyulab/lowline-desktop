import { describe, expect, it } from 'vitest'
import { csvCell, tableCsv } from '../export.js'

describe('csvCell', () => {
  it('writes values the way spreadsheets read them back', () => {
    expect([csvCell('a'), csvCell(3), csvCell(true), csvCell(false), csvCell(['x', 'y']), csvCell(null), csvCell(undefined)]).toEqual([
      'a',
      '3',
      'TRUE',
      'FALSE',
      '"x, y"',
      '',
      '',
    ])
  })

  it('quotes a value holding a comma, a quote or a line break, doubling its quotes', () => {
    expect(csvCell('말하길 "안녕"')).toBe('"말하길 ""안녕"""')
    expect(csvCell('첫 줄\n둘째 줄')).toBe('"첫 줄\n둘째 줄"')
  })

  it('keeps a spreadsheet from running a value as a formula', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`)
    expect(csvCell('+1 담당')).toBe("'+1 담당")
    expect(csvCell('@sum')).toBe("'@sum")
    // A negative number is a number.
    expect(csvCell('-3')).toBe('-3')
    expect(csvCell('-x')).toBe("'-x")
  })
})

describe('tableCsv', () => {
  it('writes a heading row of labels, the document each row is, and one line per row', () => {
    const csv = tableCsv(
      {
        template: 'intake@1',
        columns: [
          { name: '요청', type: 'text' },
          { name: '재현됨', type: 'checkbox' },
        ],
        rows: [
          { path: '문서/접수-1.md', values: { 요청: '토너', 재현됨: false } },
          { path: '문서/접수-2.md', values: { 요청: '프로젝터, 회의실' } },
        ],
      },
      (field) => (field === '요청' ? '요청 내용' : field),
      '문서',
    )
    expect(csv).toBe('﻿문서,요청 내용,재현됨\r\n접수-1,토너,FALSE\r\n접수-2,"프로젝터, 회의실",\r\n')
  })

  it('names, in a last column, the fields of each row another program only proposed — the values stay as they are', () => {
    const table = {
      template: 'intake@1',
      columns: [
        { name: '요청', type: 'text' },
        { name: '분류', type: 'select' },
        { name: '담당', type: 'select' },
      ],
      rows: [
        { path: '문서/접수-1.md', values: { 요청: '토너', 분류: '소모품', 담당: '총무' } },
        { path: '문서/접수-2.md', values: { 요청: '프로젝터', 분류: '장비' } },
      ],
    }
    const proposedIn = (path: string) => new Set(path.endsWith('접수-1.md') ? ['분류', '담당'] : [])
    const label = (field: string) => (field === '분류' ? '분류 칸' : field)
    expect(tableCsv(table, label, '문서', { heading: '확인 전 값', proposedIn })).toBe(
      '﻿문서,요청,분류 칸,담당,확인 전 값\r\n접수-1,토너,소모품,총무,"분류 칸, 담당"\r\n접수-2,프로젝터,장비,,\r\n',
    )
    // None proposed: no such column.
    expect(tableCsv(table, label, '문서', { heading: '확인 전 값', proposedIn: () => new Set() })).toBe(
      '﻿문서,요청,분류 칸,담당\r\n접수-1,토너,소모품,총무\r\n접수-2,프로젝터,장비,\r\n',
    )
  })
})
