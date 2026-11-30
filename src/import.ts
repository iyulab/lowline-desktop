// Bringing existing records in: rows copied from a spreadsheet become documents of a template, so
// suggestions have confirmed values to learn from on the first day. Each row is a document; the
// first row names the columns, matched to the template's fields by label or name.

import { parseFormdown } from '@formdown/core'
import type { FieldValue, FieldValues } from './documents.js'
import type { DocumentNames } from './references.js'

export interface ImportField {
  name: string
  label: string
  type: string
  /** A checkbox with options: its value is a list. */
  multiple: boolean
  /** The value an option's shown text stands for (`value=Label`), so a cell may hold either. */
  valueOf?: Record<string, string>
  options: string[]
  /** The template whose documents the field names (`@고객 -> customer: [select]`): a cell names one of them. */
  reference?: string
}

/**
 * What a column that fills no field is kept for: `date` — when each record was made, the day its file
 * is named by; `name` — a code that tells the records apart (a case number), put in the file name.
 * Without these, imported records all look made today and are told apart only by a number.
 */
export type ColumnUse = 'date' | 'name'

/** One column of the pasted rows and the field it fills, if any — or else what it is kept for. */
export interface ColumnMatch {
  heading: string
  field?: string
  use?: ColumnUse
}

/** A document to create: its values, and — from the columns kept for them — its day and name. */
export interface ImportRecord {
  values: FieldValues
  date?: Date
  name?: string
}

/** A value that does not fit its field: kept as written, and shown so the person can check it. */
export interface ImportProblem {
  /** 1-based, counting the heading row: the row number the spreadsheet shows. */
  row: number
  /** The field — or, for a day that could not be read, the column's heading. */
  field: string
  value: string
  /**
   * Why it does not fit when it is not an option: it names no one document of the template the field refers to
   * (`reference`), or it is no day — for a date field, the column of the records' day — or no day and time, for a
   * date and time field (`date`).
   */
  reason?: 'reference' | 'date'
}

export interface ImportPlan {
  columns: ColumnMatch[]
  /** One entry per document to create, in row order. */
  documents: ImportRecord[]
  problems: ImportProblem[]
  /** Rows that fill no field. */
  skipped: number
}

/**
 * The records a model read out of text, from its reply: the JSON array in the reply's last fenced block — or the reply
 * itself — each an object of field → value. Null when the reply holds no such array.
 */
export function recordsFromReply(reply: string): Record<string, unknown>[] | null {
  const blocks = [...reply.matchAll(/```[ \t]*(?:json)?[ \t]*\r?\n([\s\S]*?)```/g)].map((m) => m[1])
  for (const text of [...blocks.reverse(), reply]) {
    const start = text.indexOf('[')
    const end = text.lastIndexOf(']')
    if (start < 0 || end < start) continue
    try {
      const parsed: unknown = JSON.parse(text.slice(start, end + 1))
      if (Array.isArray(parsed) && parsed.every((r) => typeof r === 'object' && r !== null && !Array.isArray(r)))
        return parsed as Record<string, unknown>[]
    } catch {
      // Not JSON: the next candidate, if any.
    }
  }
  return null
}

/**
 * Text cut into pieces of about `size` characters for a model to read one at a time, so each is read within one
 * request's time and its answer is not cut short: at blank lines first — a mail or a note stays whole — then, for a
 * paragraph longer than that, at line ends. A line longer than `size` is a piece of its own; nothing is cut inside one.
 */
export function textPieces(text: string, size: number): string[] {
  const lines = (paragraph: string) => paragraph.split(/\r?\n/)
  const units = text
    .split(/\r?\n\s*\r?\n/)
    .flatMap((paragraph) => (paragraph.length > size ? lines(paragraph) : [paragraph]))
    .map((unit) => unit.trim())
    .filter(Boolean)
  const pieces: string[] = []
  for (const unit of units) {
    const last = pieces.length - 1
    if (last >= 0 && pieces[last].length + 1 + unit.length <= size) pieces[last] += `\n${unit}`
    else pieces.push(unit)
  }
  return pieces
}

/** A value as a spreadsheet cell holds it: a list as its items joined, a yes or no as 예 or 아니오, anything else as nothing. */
function cellOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return value ? '예' : '아니오'
  if (Array.isArray(value)) return value.filter((v) => typeof v === 'string' || typeof v === 'number').join(', ')
  return ''
}

/**
 * Records as rows to plan, as pasted rows are planned: the template's field names as headings, then one row per record
 * with the value each holds for a field — keyed by the field's name or its label.
 */
export function rowsFromRecords(records: Record<string, unknown>[], fields: ImportField[]): string[][] {
  const keyed = (record: Record<string, unknown>, field: ImportField) => {
    const key = Object.keys(record).find((k) => normalize(k) === normalize(field.name) || normalize(k) === normalize(field.label))
    return key === undefined ? '' : cellOf(record[key])
  }
  return [fields.map((f) => f.name), ...records.map((record) => fields.map((f) => keyed(record, f)))]
}

/** The fields of a template, as an import can fill them. */
export function importFields(templateSource: string): ImportField[] {
  return parseFormdown(templateSource).forms.map((f) => {
    const options = (f.options ?? []).map((o) => o.value)
    const labelled = (f.options ?? []).filter((o) => o.label !== undefined)
    return {
      name: f.name,
      label: f.label ?? f.name,
      type: f.type,
      multiple: f.type === 'checkbox' && options.length > 0,
      options,
      ...(labelled.length > 0 ? { valueOf: Object.fromEntries(labelled.map((o) => [o.label!, o.value])) } : {}),
      // One document of another template (`->`), as the projection reads it; many to many (`<->`) is not read yet.
      ...(f.relation?.type === 'fk' ? { reference: f.relation.target } : {}),
    }
  })
}

/** Headings compare without case, surrounding space, or the difference between `_` and a space. */
const normalize = (text: string) => text.trim().replace(/[\s_]+/g, ' ').toLowerCase()

/** Matches each heading to the field whose label or name it spells; a field is filled once. */
export function matchColumns(headings: string[], fields: ImportField[]): ColumnMatch[] {
  const taken = new Set<string>()
  return headings.map((heading) => {
    const wanted = normalize(heading)
    const field = fields.find(
      (f) => !taken.has(f.name) && (normalize(f.label) === wanted || normalize(f.name) === wanted),
    )
    if (!field || !wanted) return { heading }
    taken.add(field.name)
    return { heading, field: field.name }
  })
}

const YES = new Set(['true', 'yes', 'y', 'o', '1', '예', '네', '✓', '✔', 'v'])
const NO = new Set(['false', 'no', 'n', 'x', '0', '아니오', '아니요'])

/**
 * A cell as a field value. Empty cells fill nothing. A value that does not fit the field — an
 * option the field does not offer, a check mark it cannot read, a name that is no document of the
 * template a reference field refers to — is kept as written (nothing the person had is dropped) and
 * reported. A reference field holds the id of the document its cell names, by `names`; a cell that
 * already holds such an id is kept.
 */
export function cellValue(
  field: ImportField,
  text: string,
  names?: DocumentNames,
): { value?: FieldValue; fits: boolean; reason?: 'reference' | 'date' } {
  const cell = text.trim()
  if (!cell) return { fits: true }
  if (field.reference) {
    const id = names?.idOf(field.reference, cell) ?? (names?.nameOf(field.reference, cell) !== undefined ? cell : undefined)
    return id ? { value: id, fits: true } : { value: cell, fits: false, reason: 'reference' }
  }
  if (field.type === 'checkbox' && !field.multiple) {
    const answer = cell.toLowerCase()
    if (YES.has(answer)) return { value: true, fits: true }
    if (NO.has(answer)) return { value: false, fits: true }
    return { value: cell, fits: false }
  }
  if (field.multiple) {
    const chosen = cell
      .split(/[,;\n]/)
      .map((c) => c.trim())
      .filter(Boolean)
    const values = chosen.map((c) => field.valueOf?.[c] ?? c)
    return { value: values, fits: values.every((c) => field.options.includes(c)) }
  }
  if (field.options.length > 0) {
    const value = field.valueOf?.[cell] ?? cell
    return { value, fits: field.options.includes(value) }
  }
  // A day is kept as the form writes one — `2026-01-15`, and `2026-01-15T14:30` with its time — so that it reads as
  // a day wherever the document is read, not as the spreadsheet happened to write it.
  if (field.type === 'date') {
    // A time after the day is let go — the field holds a day; anything else after it (a range, a note) is not, and
    // the cell is kept as written rather than cut to its day.
    const day = readDay(cell)
    const fits = day && (day.rest.trim() === '' || readTime(day.rest) !== undefined)
    return fits ? { value: isoDay(day.date), fits: true } : { value: cell, fits: false, reason: 'date' }
  }
  if (field.type === 'datetime-local') {
    const at = parseRecordDateTime(cell)
    return at ? { value: at, fits: true } : { value: cell, fits: false, reason: 'date' }
  }
  return { value: cell, fits: true }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** A day as the form writes one: `2026-01-15`. */
export const isoDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

/**
 * A day as spreadsheets write it — `2026-01-15`, `2026/1/15 14:30`, `2026. 1. 15.`, `2026년 1월 15일` —
 * at midnight local time, or undefined when the text is not one, or names a day that does not exist.
 */
export function parseRecordDate(text: string): Date | undefined {
  return readDay(text)?.date
}

/** A day as `parseRecordDate` reads one, and what is written after it. */
function readDay(text: string): { date: Date; rest: string } | undefined {
  const match = /^\s*(\d{4})\s*(?:[-./]\s*|년\s*)(\d{1,2})\s*(?:[-./]\s*|월\s*)(\d{1,2})\s*(?:일|\.)?(?:[\sT](.*))?$/.exec(text)
  if (!match) return undefined
  const [year, month, day] = match.slice(1, 4).map(Number)
  const date = new Date(year, month - 1, day)
  const exists = date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
  return exists ? { date, rest: match[4] ?? '' } : undefined
}

/**
 * A day and a time of day as spreadsheets write them — a day `parseRecordDate` reads, then `14:30` or `14:30:05` —
 * as the form writes them, `2026-01-15T14:30`; undefined without a time, or with one that is not.
 */
export function parseRecordDateTime(text: string): string | undefined {
  const day = readDay(text)
  const time = day && readTime(day.rest)
  return day && time ? `${isoDay(day.date)}T${time}` : undefined
}

/** A time of day — `14:30`, `9:05:07` — as the form writes one, `14:30` · `09:05:07`; undefined for anything else. */
function readTime(text: string): string | undefined {
  const time = /^\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*$/.exec(text)
  if (!time) return undefined
  const [hour, minute, second] = [Number(time[1]), Number(time[2]), time[3] === undefined ? undefined : Number(time[3])]
  if (hour > 23 || minute > 59 || (second !== undefined && second > 59)) return undefined
  return `${pad(hour)}:${pad(minute)}${second === undefined ? '' : `:${pad(second)}`}`
}

/** Longest value read as a code — a case number, not a sentence. */
const CODE_LENGTH = 20

/**
 * What the columns that fill no field are probably for: the first whose every value is a day, as the
 * records' day; the first other whose values are on every record, all different, and short words
 * without spaces — codes, not notes — as their name.
 */
function guessUses(columns: ColumnMatch[], records: string[][]): (ColumnUse | undefined)[] {
  const cells = (i: number) => records.map((r) => (r[i] ?? '').trim())
  const uses: (ColumnUse | undefined)[] = columns.map(() => undefined)
  const dates = columns.findIndex((c, i) => {
    const values = cells(i).filter(Boolean)
    return !c.field && values.length > 0 && values.every((v) => parseRecordDate(v))
  })
  if (dates >= 0) uses[dates] = 'date'
  const names = columns.findIndex((c, i) => {
    if (c.field || i === dates) return false
    const values = cells(i)
    return (
      values.length > 0 &&
      values.every((v) => v && v.length <= CODE_LENGTH && !/\s/.test(v) && !parseRecordDate(v)) &&
      new Set(values).size === values.length
    )
  })
  if (names >= 0) uses[names] = 'name'
  return uses
}

/**
 * What importing `rows` (the first one naming the columns) into a template would create. `uses` says
 * what each column that fills no field is kept for; without it, `guessUses` guesses. `names` are the
 * vault's documents, which a reference field's cells name.
 */
export function planImport(rows: string[][], fields: ImportField[], uses?: (ColumnUse | undefined)[], names?: DocumentNames): ImportPlan {
  const [headings = [], ...records] = rows
  const matched = matchColumns(headings, fields)
  const filling = records.filter((cells) =>
    matched.some((column, i) => column.field && fields.some((f) => f.name === column.field && cellValue(f, cells[i] ?? '').value !== undefined)),
  )
  const chosen = uses ?? guessUses(matched, filling)
  const columns = matched.map((c, i) => (c.field || !chosen[i] ? c : { ...c, use: chosen[i] }))
  const byName = new Map(fields.map((f) => [f.name, f]))
  const documents: ImportRecord[] = []
  const problems: ImportProblem[] = []
  let skipped = 0
  records.forEach((cells, index) => {
    const record: ImportRecord = { values: {} }
    columns.forEach((column, i) => {
      const cell = (cells[i] ?? '').trim()
      if (column.use === 'name' && cell) record.name = cell
      if (column.use === 'date' && cell) {
        record.date = parseRecordDate(cell)
        if (!record.date) problems.push({ row: index + 2, field: column.heading, value: cell, reason: 'date' })
      }
      const field = column.field ? byName.get(column.field) : undefined
      if (!field) return
      const { value, fits, reason } = cellValue(field, cells[i] ?? '', names)
      if (value === undefined) return
      record.values[field.name] = value
      if (!fits) problems.push({ row: index + 2, field: field.name, value: cell, ...(reason ? { reason } : {}) })
    })
    if (Object.keys(record.values).length === 0) {
      skipped++
      // A row that makes no document has nothing to report.
      while (problems.length && problems[problems.length - 1].row === index + 2) problems.pop()
    } else documents.push(record)
  })
  return { columns, documents, problems, skipped }
}
