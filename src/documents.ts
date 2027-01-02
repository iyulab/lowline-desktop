// Templates and documents as text. A template is a Formdown file whose front matter carries
// its `id` and `version`. A document is a copy of the template body whose front matter records
// which template it came from (`template: <id>@<version>`), its own id (`lowline.id`, see
// `identity.ts`) and the value of each field. `template` and `lowline` are not field values.

import { defaultValue, formatOptions, getSchema, parseFormdown, parseOptionList, readFrontMatter, setFieldAttribute, updateFrontMatter, type FieldSuggest } from '@formdown/core'
import { templateId } from './template-revision.js'

/** What each field says of suggesting its value, by name, as Formdown read its `suggest:*` attributes. */
export function saidOf(forms: readonly { name: string; suggest?: FieldSuggest }[]): Map<string, FieldSuggest> {
  return new Map(forms.flatMap((f) => (f.suggest ? [[f.name, f.suggest] as const] : [])))
}

/**
 * The fields a template turns suggestions on for. Off unless the author says so: on the field itself, with Formdown's
 * `suggest:role=judged` (and not `suggest:policy=off`) — what any tool that reads Formdown reads too — or, as templates
 * written before said it, by name under the front matter's `lowline.suggest`. Where a field says its role or that it is
 * never suggested, that is what counts; the front matter's list speaks for the rest. Names that are not fields of the
 * template are ignored. The front matter's names come first, in its order, then the fields only their own attributes
 * turn on, in template order.
 */
export function suggestFields(
  data: Record<string, unknown> | undefined,
  fields: readonly { name: string }[],
  said: ReadonlyMap<string, FieldSuggest>,
): string[] {
  const lowline = data?.lowline
  const named = typeof lowline === 'object' && lowline !== null ? (lowline as { suggest?: unknown }).suggest : undefined
  const listed = Array.isArray(named) ? named.filter((n): n is string => typeof n === 'string') : []
  const own = (name: string): boolean | undefined => {
    const suggest = said.get(name)
    if (suggest?.policy === 'off') return false
    return suggest?.role === undefined ? undefined : suggest.role === 'judged'
  }
  const known = new Set(fields.map((f) => f.name))
  const fromList = listed.filter((n) => known.has(n) && own(n) !== false)
  const fromFields = fields.map((f) => f.name).filter((n) => own(n) === true && !fromList.includes(n))
  return [...new Set([...fromList, ...fromFields])]
}

/**
 * The priors a template carries for its judgment fields, by field (front matter `lowline.prior`): thresholds measured on
 * records kept elsewhere — a sample's — answering a field until its own thresholds stand. Each is the engine's own
 * shape and is handed on as written; the engine says whether it fits (measured on another score scale, keyed on fields
 * the form does not have). What cannot be handed on is said, never dropped in silence: a name that is not a judgment
 * field of the template, a prior that is not an object with its `promises`, or one without the score scale its
 * thresholds are on (`scale`) — the shape before a prior said it, which cannot be told to fit.
 */
export function readPrior(
  data: Record<string, unknown> | undefined,
  judged: readonly string[],
): { prior?: Record<string, Record<string, unknown>>; problems: Extract<TemplateProblem, { kind: 'unknown-prior' | 'invalid-prior' | 'old-prior' }>[] } {
  const lowline = data?.lowline
  const named = typeof lowline === 'object' && lowline !== null ? (lowline as { prior?: unknown }).prior : undefined
  if (named === undefined || named === null) return { problems: [] }
  if (typeof named !== 'object' || Array.isArray(named)) return { problems: [{ kind: 'invalid-prior', name: '' }] }
  const prior: Record<string, Record<string, unknown>> = {}
  const problems: Extract<TemplateProblem, { kind: 'unknown-prior' | 'invalid-prior' | 'old-prior' }>[] = []
  for (const [name, value] of Object.entries(named as Record<string, unknown>)) {
    if (!judged.includes(name)) problems.push({ kind: 'unknown-prior', name })
    else if (typeof value !== 'object' || value === null || Array.isArray(value) || typeof (value as { promises?: unknown }).promises !== 'object')
      problems.push({ kind: 'invalid-prior', name })
    else if (typeof (value as { scale?: unknown }).scale !== 'number') problems.push({ kind: 'old-prior', name })
    else prior[name] = { ...(value as Record<string, unknown>), field: name }
  }
  return Object.keys(prior).length > 0 ? { prior, problems } : { problems }
}

/**
 * The revision each judgment field is learned from (front matter `lowline.learn-from`): a document written with an
 * earlier revision keeps its value in that field, but suggestions neither learn it nor count it — the field's values
 * came to mean something else from that revision on. A revision is written as in `version` (a number or a text). A
 * name that is not a judgment field, or a revision that is not a number or a text, is a problem and is not used.
 */
export function readLearnFrom(
  data: Record<string, unknown> | undefined,
  judged: readonly string[],
): { learnFrom?: Record<string, string>; problems: Extract<TemplateProblem, { kind: 'unknown-learn-from' | 'invalid-learn-from' }>[] } {
  const lowline = data?.lowline
  const named = typeof lowline === 'object' && lowline !== null ? (lowline as Record<string, unknown>)['learn-from'] : undefined
  if (named === undefined || named === null) return { problems: [] }
  if (typeof named !== 'object' || Array.isArray(named)) return { problems: [{ kind: 'invalid-learn-from', name: '' }] }
  const learnFrom: Record<string, string> = {}
  const problems: Extract<TemplateProblem, { kind: 'unknown-learn-from' | 'invalid-learn-from' }>[] = []
  for (const [name, value] of Object.entries(named as Record<string, unknown>)) {
    if (!judged.includes(name)) problems.push({ kind: 'unknown-learn-from', name })
    else if ((typeof value !== 'number' || !Number.isFinite(value)) && (typeof value !== 'string' || value.trim() === ''))
      problems.push({ kind: 'invalid-learn-from', name })
    else learnFrom[name] = String(value).trim()
  }
  return Object.keys(learnFrom).length > 0 ? { learnFrom, problems } : { problems }
}

/** A field's value: text, a list of texts (checkbox group), or a boolean (single checkbox). */
export type FieldValue = string | string[] | boolean
export type FieldValues = Record<string, FieldValue>

export interface TemplateInfo {
  id: string
  version: string
  /** `<id>@<version>`, as written in a document's `template` key. */
  ref: string
}

export class TemplateError extends Error {}

/** Front matter keys a document uses for itself, not for field values. */
const RESERVED_KEYS = ['template', 'lowline']

/** Reads a template's identity from its front matter. There is no fallback: no id, no template. */
export function templateInfo(source: string): TemplateInfo {
  const data = readFrontMatter(source)?.frontMatter.data ?? {}
  const id = data.id
  const version = data.version
  if (typeof id !== 'string' || id.trim() === '') {
    throw new TemplateError('missing-id')
  }
  if ((typeof version !== 'string' && typeof version !== 'number') || String(version).trim() === '') {
    throw new TemplateError('missing-version')
  }
  if (/[@\s]/.test(id)) {
    throw new TemplateError('invalid-id')
  }
  // A document keeps these beside its values in front matter: a field of the same name would overwrite them.
  if (parseFormdown(source).forms.some((f) => RESERVED_KEYS.includes(f.name))) {
    throw new TemplateError('reserved-field')
  }
  return { id, version: String(version), ref: `${id}@${version}` }
}

/** The template text after its front matter, byte for byte. */
export function templateBody(source: string): string {
  const span = readFrontMatter(source)?.frontMatter.span
  if (!span) return source
  return source.slice(span.end).replace(/^\r?\n/, '')
}

/**
 * Front matter changes that record `values`; empty text or an empty list removes its key.
 * A boolean is always recorded — an unchecked box is `false`, not a missing value.
 */
function valueChanges(values: FieldValues): Record<string, unknown> {
  const changes: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(values)) {
    const empty = Array.isArray(value) ? value.length === 0 : value === ''
    changes[name] = empty ? undefined : value
  }
  return changes
}

/**
 * Field values from front matter or form data. Text, lists and booleans keep their type — a
 * checkbox written as text ("true") would read back as a different value. Other scalars
 * (numbers, dates) are read as text; missing values are dropped.
 */
export function fieldValues(data: Record<string, unknown>): FieldValues {
  const values: FieldValues = {}
  for (const [name, value] of Object.entries(data)) {
    if (value === undefined || value === null) continue
    if (typeof value === 'boolean') values[name] = value
    else if (Array.isArray(value)) values[name] = value.map(String)
    else values[name] = String(value)
  }
  return values
}

/**
 * The values a form drawn from `content` is handed, so that it shows what the document holds. Formdown draws the default
 * a field writes (`value="…"`, or its value in the front matter) where it is handed nothing. A new document starts with
 * those defaults; one that exists (`held`) shows a field it holds no value for as empty — emptied by a person, or held
 * back because another program only proposed it.
 */
export function shownValues(content: string, values: FieldValues, held: boolean): FieldValues {
  const shown = { ...values }
  for (const [name, field] of Object.entries(getSchema(content))) {
    if (field.value === undefined || name in values) continue
    if (held) shown[name] = ''
    else Object.assign(shown, fieldValues({ [name]: defaultValue(field) }))
  }
  return shown
}

/** A field left empty: no value, empty text, or no item picked. */
export function isEmpty(value: FieldValues[string] | undefined): boolean {
  return value === undefined || value === '' || (Array.isArray(value) && value.length === 0)
}

/** A saved value, as the vault's front matter holds it (a key written empty reads as null). */
export function holdsValue(value: unknown): boolean {
  return value !== undefined && value !== null && !isEmpty(value as FieldValues[string])
}

/**
 * A new document filled in from `templateSource`, named by `id`. `proposed` marks values a person has not decided —
 * judgment field → who wrote it — under `lowline.proposed`, so they are suggested in the field and not learned from
 * until a person settles them; a field it names that holds no value is not marked. `knownAs` is what documents written
 * before it call it (`lowline.known-as`).
 */
export function newDocument(
  templateSource: string,
  values: FieldValues,
  id: string,
  proposed: Record<string, string> = {},
  knownAs: readonly string[] = [],
): string {
  const { ref } = templateInfo(templateSource)
  const marked = Object.fromEntries(Object.entries(proposed).filter(([field]) => holdsValue(values[field])))
  const lowline = { id, ...(knownAs.length > 0 ? { [KNOWN_AS]: knownAs } : {}), ...(Object.keys(marked).length > 0 ? { proposed: marked } : {}) }
  return updateFrontMatter(templateBody(templateSource), { template: ref, lowline, ...valueChanges(values) })
}

/**
 * A document moved to its template's revision now: its front matter stays as it is — every value it holds,
 * one in a field the revision no longer has included — naming the revision, above the revision's body. The
 * document is still the same document: it keeps its id and what it confirmed.
 */
export function reviseDocument(documentSource: string, templateSource: string): string {
  const { ref } = templateInfo(templateSource)
  return updateFrontMatter(withTemplateBody(documentSource, templateSource), { template: ref })
}

/** A document's front matter, as it is, above `templateSource`'s body. */
export function withTemplateBody(documentSource: string, templateSource: string): string {
  const span = readFrontMatter(documentSource)?.frontMatter.span
  const newline = documentSource.includes('\r\n') ? '\r\n' : '\n'
  const body = templateBody(templateSource)
  return span ? documentSource.slice(0, span.end) + newline + body : body
}

/**
 * Whether a document's body has fields to fill. A document is a copy of its template's body, but one another
 * program wrote may carry its front matter alone.
 */
export function hasFields(documentSource: string): boolean {
  return parseFormdown(documentSource).forms.length > 0
}

/** Gives a document the id `id`; other keys under `lowline`, and the rest of the file, stay as they are. */
export function setDocumentId(documentSource: string, id: string): string {
  const lowline = readFrontMatter(documentSource)?.frontMatter.data.lowline
  const rest = typeof lowline === 'object' && lowline !== null && !Array.isArray(lowline) ? lowline : {}
  return updateFrontMatter(documentSource, { lowline: { ...rest, id } })
}

/**
 * A copy of a document made a document of its own, with the id `id`. The texts other documents wrote for the one it was
 * copied from (`lowline.known-as`) stay with that one: on both, they would say neither.
 */
export function separateDocument(documentSource: string, id: string): string {
  const lowline = readFrontMatter(documentSource)?.frontMatter.data.lowline
  const own = typeof lowline === 'object' && lowline !== null && !Array.isArray(lowline) ? (lowline as Record<string, unknown>) : {}
  const { [KNOWN_AS]: _, ...rest } = own
  return updateFrontMatter(documentSource, { lowline: { ...rest, id } })
}

/** Adds `texts` to what other documents call this one (`lowline.known-as`); the rest of the file stays as it is. */
export function addKnownAs(documentSource: string, texts: readonly string[]): string {
  const lowline = readFrontMatter(documentSource)?.frontMatter.data.lowline
  const rest = typeof lowline === 'object' && lowline !== null && !Array.isArray(lowline) ? (lowline as Record<string, unknown>) : {}
  const known = knownAsOf(rest[KNOWN_AS])
  const all = knownAsOf([...known, ...texts])
  return all.length === known.length ? documentSource : updateFrontMatter(documentSource, { lowline: { ...rest, [KNOWN_AS]: all } })
}

/** Records new field values in an existing document; the body stays as it is. */
export function updateDocument(documentSource: string, values: FieldValues): string {
  return updateFrontMatter(documentSource, valueChanges(values))
}

/**
 * A document's template reference, id and values, read from its front matter alone — and `proposed`, the judgment fields
 * whose value another program wrote as a suggestion rather than a person's decision (`lowline.proposed`: field → who
 * wrote it, shown to the person; empty when not said). A value under it is not learned from until a person settles it.
 * `knownAs` is what other documents wrote for this one before they named it by its id (`lowline.known-as`).
 */
export function documentFrontMatter(documentSource: string): {
  template?: string
  id?: string
  values: Record<string, unknown>
  proposed?: Record<string, string>
  knownAs?: string[]
} {
  const { template, lowline, ...values } = readFrontMatter(documentSource)?.frontMatter.data ?? {}
  const own = typeof lowline === 'object' && lowline !== null && !Array.isArray(lowline) ? (lowline as Record<string, unknown>) : {}
  const id = own.id
  const proposed = proposedOf(own.proposed)
  const knownAs = knownAsOf(own[KNOWN_AS])
  return {
    ...(typeof template === 'string' ? { template } : {}),
    ...(typeof id === 'string' && id ? { id } : {}),
    values,
    ...(proposed ? { proposed } : {}),
    ...(knownAs.length > 0 ? { knownAs } : {}),
  }
}

const KNOWN_AS = 'known-as'

/** `lowline.known-as` as texts: one text or a list of them, a number read as it is written; anything else says nothing. */
function knownAsOf(written: unknown): string[] {
  const texts = (Array.isArray(written) ? written : [written])
    .filter((t) => typeof t === 'string' || typeof t === 'number')
    .map((t) => String(t).trim())
  return [...new Set(texts.filter((t) => t !== ''))]
}

/**
 * Takes the marks off `fields` under `lowline.proposed` — values a person has now decided — dropping the key once none
 * is left. Other keys under `lowline`, and the rest of the file, stay as they are.
 */
export function settleProposed(documentSource: string, fields: readonly string[]): string {
  const lowline = readFrontMatter(documentSource)?.frontMatter.data.lowline
  if (typeof lowline !== 'object' || lowline === null || Array.isArray(lowline)) return documentSource
  const { proposed, ...rest } = lowline as Record<string, unknown>
  if (typeof proposed !== 'object' || proposed === null || Array.isArray(proposed)) return documentSource
  const left = Object.fromEntries(Object.entries(proposed).filter(([field]) => !fields.includes(field)))
  if (Object.keys(left).length === Object.keys(proposed).length) return documentSource
  const next = Object.keys(left).length > 0 ? { ...rest, proposed: left } : rest
  return updateFrontMatter(documentSource, { lowline: Object.keys(next).length > 0 ? next : undefined })
}

/** `lowline.proposed` as field → who wrote it: a name that is not text reads as unsaid; anything but a map, as none. */
function proposedOf(marks: unknown): Record<string, string> | undefined {
  if (typeof marks !== 'object' || marks === null || Array.isArray(marks)) return undefined
  const proposed: Record<string, string> = {}
  for (const [field, by] of Object.entries(marks)) proposed[field] = typeof by === 'string' ? by.trim() : ''
  return Object.keys(proposed).length > 0 ? proposed : undefined
}

/**
 * The value that names a document: the first field, in template order, holding text.
 * Choice fields (select, radio, checkbox) are skipped — "high" names nothing.
 */
export function documentTitle(source: string, values: FieldValues): string | undefined {
  for (const field of parseFormdown(source).forms) {
    if (['select', 'radio', 'checkbox'].includes(field.type)) continue
    const value = values[field.name]
    if (typeof value === 'string' && value.trim()) return value
  }
  return undefined
}

/**
 * The values of a new document of `source` named `name`: the name in the field that names a document (`documentTitle`
 * reads it back) — the first field, in template order, that holds text. None when the template has no such field; its
 * file name alone names it then.
 */
export function namedValues(source: string, name: string): FieldValues {
  const field = parseFormdown(source).forms.find((f) => !['select', 'radio', 'checkbox'].includes(f.type))
  return field ? { [field.name]: name } : {}
}

/**
 * A file name for a new document: the date, then the first field value that reads as a
 * title. Characters that are not allowed in file names are replaced.
 */
export function documentFileName(date: Date, title: string | undefined): string {
  const day = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
  const cleaned = fileNameTitle(title ?? '')
  return cleaned ? `${day}-${cleaned}.md` : `${day}.md`
}

/**
 * A title as a new document's file name holds it, after its day: characters a file name cannot hold become spaces,
 * runs of space one, and it is cut to 60 characters, without a dot or space at its end.
 */
export function fileNameTitle(title: string): string {
  return title
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .replace(/[. ]+$/, '')
}

/** The name a file is shown by (R-1): its file name, without `suffix`. */
export function fileName(path: string, suffix: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1)
  return base.endsWith(suffix) ? base.slice(0, -suffix.length) : base
}

/**
 * The file name for a name a person typed — what the lists show a document or template by (R-1) —
 * with `suffix` after it, or `null` when it cannot be one: empty, or holding a character a file name
 * cannot.
 */
export function fileNameFor(name: string, suffix: string): string | null {
  const trimmed = name.trim().replace(/[. ]+$/, '')
  if (!trimmed || /[\\/:*?"<>|\u0000-\u001f]/.test(trimmed)) return null
  return `${trimmed}${suffix}`
}

/**
 * Turns suggestions on or off for one field of a template, on the field itself: Formdown's `suggest:role=judged`
 * (any tool that reads Formdown reads it), and no `suggest:policy=off`. The field leaves the front matter's
 * `lowline.suggest`, where templates written before kept the choice, so it is said in one place; other names and keys
 * under `lowline`, and everything else in the file, are left as they are.
 */
export function setSuggest(templateSource: string, field: string, on: boolean): string {
  let source = setFieldAttribute(templateSource, field, 'suggest:role', on ? 'judged' : undefined)
  const policy = parseFormdown(source).forms.find((f) => f.name === field)?.suggest?.policy
  if (on && policy === 'off') source = setFieldAttribute(source, field, 'suggest:policy', undefined)
  const data = readFrontMatter(source)?.frontMatter.data ?? {}
  const lowline = typeof data.lowline === 'object' && data.lowline !== null && !Array.isArray(data.lowline) ? (data.lowline as Record<string, unknown>) : {}
  if (!Array.isArray(lowline.suggest) || !lowline.suggest.includes(field)) return source
  const suggest = lowline.suggest.filter((n) => n !== field)
  const { suggest: _, ...rest } = lowline
  const next = suggest.length > 0 ? { ...rest, suggest } : rest
  return updateFrontMatter(source, { lowline: Object.keys(next).length > 0 ? next : undefined })
}

/**
 * Moves what a template written before fields said it keeps in its front matter — its judgment fields under
 * `lowline.suggest`, their class lengths under `lowline.coarse` — onto the fields themselves, as Formdown's
 * `suggest:role=judged` and `suggest:coarse`, so the template means the same with the choice said in one place. A field
 * that already says its own role or class length keeps it (its word was the one that counted). A name that is not a
 * field stays in the front matter, where the template's page says so. Undefined when there is nothing to move.
 */
export function moveSuggestToFields(templateSource: string): string | undefined {
  const data = readFrontMatter(templateSource)?.frontMatter.data ?? {}
  const lowline = typeof data.lowline === 'object' && data.lowline !== null && !Array.isArray(data.lowline) ? (data.lowline as Record<string, unknown>) : {}
  const forms = parseFormdown(templateSource).forms
  const field = (name: string) => forms.find((f) => f.name === name)
  const listed = Array.isArray(lowline.suggest) ? lowline.suggest : []
  const coarse = typeof lowline.coarse === 'object' && lowline.coarse !== null && !Array.isArray(lowline.coarse) ? (lowline.coarse as Record<string, unknown>) : {}
  const moved = listed.filter((n): n is string => typeof n === 'string' && field(n) !== undefined)
  const movedCoarse = Object.keys(coarse).filter((n) => field(n) !== undefined)
  if (moved.length === 0 && movedCoarse.length === 0) return undefined

  let source = templateSource
  for (const name of moved) {
    if (field(name)?.suggest?.role === undefined) source = setFieldAttribute(source, name, 'suggest:role', 'judged')
  }
  for (const name of movedCoarse) {
    const n = coarse[name]
    if (field(name)?.suggest?.coarse === undefined && Number.isInteger(n) && (n as number) >= 1) {
      source = setFieldAttribute(source, name, 'suggest:coarse', String(n))
    }
  }
  const { suggest: _s, coarse: _c, ...rest } = lowline
  const strays = listed.filter((n) => !moved.includes(n as string))
  const strayCoarse = Object.fromEntries(Object.entries(coarse).filter(([n]) => !movedCoarse.includes(n)))
  const next = {
    ...rest,
    ...(strays.length > 0 && { suggest: strays }),
    ...(Object.keys(strayCoarse).length > 0 && { coarse: strayCoarse }),
  }
  return updateFrontMatter(source, { lowline: Object.keys(next).length > 0 ? next : undefined })
}

/** A choice field's options as the options box shows them and reads them back: `value=Label`, comma-separated. */
export function optionsText(options: readonly { value: string; label?: string }[]): string {
  return formatOptions(options).replace(/(?<!\\),/g, ', ')
}

/**
 * Writes a choice field's options, as typed (`value=Label` or a value, comma-separated — Formdown's option
 * list), into its place in the source — or nothing (`undefined`) when there is nothing to write: no option
 * typed (a field keeps at least one), the options it already has, or no such field. The options are shown
 * without the field's "other" choice, so one written among them (`{a,b,*}`, `options="a,*(직접 입력)"`) is
 * written back with them; one written as its own `allow-other` attribute is left where it is.
 */
export function setOptions(templateSource: string, field: string, typed: string): string | undefined {
  const target = parseFormdown(templateSource).forms.find((f) => f.name === field)
  if (!target) return undefined
  const options = parseOptionList(typed).options
  const written = formatOptions(options)
  if (options.length === 0 || written === formatOptions(target.options ?? [])) return undefined
  const next = setFieldAttribute(templateSource, field, 'options', written)
  if (!target.allowOther || parseFormdown(next).forms.find((f) => f.name === field)?.allowOther) return next
  const other = target.otherLabel ? `*(${target.otherLabel})` : '*'
  return setFieldAttribute(templateSource, field, 'options', `${written},${other}`)
}

/**
 * What stands in the way of a template working as written, in the order a person would fix it: front matter
 * that cannot be read (the template has no identity then), a field name used twice (a document keeps one
 * value under it, so both fields hold the same), a condition that names no field of the template (it never
 * sees a value, so it decides the same way for every document — a `visible-if` keeps its field hidden), a computed
 * value that cannot be read or reads no field of the template (it never has a value), and a `lowline.suggest` name
 * that is not a field (nothing is suggested for it).
 */
export type TemplateProblem =
  | { kind: 'front-matter'; detail: string }
  | { kind: 'duplicate-field'; name: string; lines: number[] }
  | { kind: 'unknown-condition'; field: string; name: string }
  | { kind: 'invalid-condition'; field: string }
  | { kind: 'unknown-compute'; field: string; name: string }
  | { kind: 'invalid-compute'; field: string }
  | { kind: 'unrecognized-field'; name: string; line?: number; fix?: SourceFix }
  | { kind: 'unknown-suggest'; name: string }
  | { kind: 'unknown-prior'; name: string }
  | { kind: 'invalid-prior'; name: string }
  | { kind: 'old-prior'; name: string }
  | { kind: 'unknown-learn-from'; name: string }
  | { kind: 'invalid-learn-from'; name: string }
  | { kind: 'stray-values'; name: string; count: number }
  | { kind: 'shared-id'; id: string; names: string[] }
  | { kind: 'unknown-reference'; field: string; target: string }
  | { kind: 'many-to-many'; field: string; target: string }

/**
 * Fields the template's documents hold values in that its source does not have — a field renamed or
 * removed there. The values stay in the files, but the table and suggestions no longer see them. Each
 * with how many documents hold a value in it, most first. A source that cannot be read has none.
 */
export function strayFields(
  source: string,
  documents: readonly { template: string; values: Record<string, unknown> }[],
): Extract<TemplateProblem, { kind: 'stray-values' }>[] {
  let ref: string
  try {
    ref = templateInfo(source).ref
  } catch {
    return []
  }
  const names = new Set(parseFormdown(source).forms.map((f) => f.name))
  const counts = new Map<string, number>()
  for (const document of documents) {
    // A document of any revision is the template's (template-revision.ts).
    if (templateId(document.template) !== templateId(ref)) continue
    for (const [name, value] of Object.entries(document.values)) {
      const held = value !== null && value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0)
      if (held && !names.has(name)) counts.set(name, (counts.get(name) ?? 0) + 1)
    }
  }
  return [...counts]
    .sort(([a, m], [b, n]) => n - m || a.localeCompare(b))
    .map(([name, count]) => ({ kind: 'stray-values', name, count }))
}

/** A field edit the documents written so far may read differently; `documents` hold a value in it (0: none does). */
export type RevisionChange =
  | { kind: 'removed'; field: string; documents: number }
  | { kind: 'type'; field: string; from: string; to: string; documents: number }
  | { kind: 'option-removed'; field: string; option: string; documents: number }

/** A field edit: one a document may read differently, or one every document reads the same. */
export type FieldEdit =
  | RevisionChange
  | { kind: 'added'; field: string; documents: 0 }
  | { kind: 'label'; field: string; label: string; documents: 0 }
  | { kind: 'option-added'; field: string; option: string; documents: 0 }

/**
 * What `after` changes in the fields of `before`, each with how many of the template's documents (of any revision) hold
 * a value it concerns. Either source unreadable: none.
 */
export function fieldEdits(
  before: string,
  after: string,
  documents: readonly { template: string; values: Record<string, unknown> }[],
): FieldEdit[] {
  let id: string
  let was: ReturnType<typeof parseFormdown>['forms']
  let now: ReturnType<typeof parseFormdown>['forms']
  try {
    id = templateInfo(before).id
    templateInfo(after)
    was = parseFormdown(before).forms
    now = parseFormdown(after).forms
  } catch {
    return []
  }
  // A document of any revision is the template's (template-revision.ts).
  const own = documents.filter((d) => templateId(d.template) === id)
  const holding = (field: string, value?: string) =>
    own.filter((d) => {
      const held = d.values[field]
      if (!holdsValue(held)) return false
      return value === undefined || held === value || (Array.isArray(held) && held.includes(value))
    }).length
  const edits: FieldEdit[] = []
  for (const field of was) {
    const next = now.find((f) => f.name === field.name)
    if (!next) {
      edits.push({ kind: 'removed', field: field.name, documents: holding(field.name) })
      continue
    }
    if (next.type !== field.type) edits.push({ kind: 'type', field: field.name, from: field.type, to: next.type, documents: holding(field.name) })
    else {
      const had = new Set((field.options ?? []).map((o) => o.value))
      const kept = new Set((next.options ?? []).map((o) => o.value))
      for (const option of had) if (!kept.has(option)) edits.push({ kind: 'option-removed', field: field.name, option, documents: holding(field.name, option) })
      for (const option of kept) if (!had.has(option)) edits.push({ kind: 'option-added', field: field.name, option, documents: 0 })
    }
    const label = next.label ?? next.name
    if (label !== (field.label ?? field.name)) edits.push({ kind: 'label', field: field.name, label, documents: 0 })
  }
  const names = new Set(was.map((f) => f.name))
  for (const name of new Set(now.map((f) => f.name))) if (!names.has(name)) edits.push({ kind: 'added', field: name, documents: 0 })
  return edits
}

/**
 * What saving `after` over `before` changes in how the documents written so far read — each edit that at least one of
 * the template's documents holds a value in: a field gone (its value stays in the file, but out of the table and
 * suggestions), a field's type, an option a document holds gone. A label, a new field or option, or a field or option no
 * document holds reads every document the same and is none.
 */
export function revisionChanges(
  before: string,
  after: string,
  documents: readonly { template: string; values: Record<string, unknown> }[],
): RevisionChange[] {
  const order = { removed: 0, type: 1, 'option-removed': 2 }
  return fieldEdits(before, after, documents)
    .filter((e): e is RevisionChange => e.kind in order && e.documents > 0)
    .sort((a, b) => order[a.kind] - order[b.kind])
}

/**
 * The revision to save `source` as, over `loaded` as it was read: the next one when the edits change how the documents
 * written so far read (`revisionChanges`) — unless the person keeps this one, or the source already names another
 * revision (counted up by hand, or by a save that did not land): that one stands, never counted up twice. Undefined:
 * save the source as it is.
 */
export function revisionToSave(
  loaded: string,
  source: string,
  documents: readonly { template: string; values: Record<string, unknown> }[],
  keep: boolean,
): string | undefined {
  if (keep) return undefined
  let version: string
  try {
    version = templateInfo(loaded).version
    if (templateInfo(source).version !== version) return undefined
  } catch {
    return undefined
  }
  return revisionChanges(loaded, source, documents).length > 0 ? nextVersion(version) : undefined
}

/** The revision after `version` when it is a whole number; none to offer for any other (`2024a`, `1.2`). */
export function nextVersion(version: string): string | undefined {
  return /^\d+$/.test(version.trim()) ? String(Number(version) + 1) : undefined
}

/** The template with `version` written as its revision, a whole number as a number. */
export function withVersion(templateSource: string, version: string): string {
  return updateFrontMatter(templateSource, { version: /^\d+$/.test(version) ? Number(version) : version })
}

/**
 * Other template files with this template's id: a template's revisions are one template, so two files with
 * one id make the vault read one of them as the template (the later revision) and the other as nothing.
 */
export function sharedId(source: string, path: string, templates: readonly { ref: string; path: string; name: string }[]): TemplateProblem[] {
  let id: string
  try {
    id = templateInfo(source).id
  } catch {
    return []
  }
  const names = templates.filter((t) => t.path !== path && templateId(t.ref) === id).map((t) => t.name)
  return names.length ? [{ kind: 'shared-id', id, names }] : []
}

/**
 * Fields that refer to another template's documents and cannot: the template they name is not in the vault
 * (a template refers to its own documents too), or they name many (`<->`), which is not read yet — such a
 * field is the type it is written as.
 */
export function referenceProblems(source: string, templates: readonly { ref: string }[]): TemplateProblem[] {
  const present = new Set(templates.map((t) => templateId(t.ref)))
  try {
    present.add(templateInfo(source).id)
  } catch {
    // A template that cannot be read has no id of its own to refer to.
  }
  const problems: TemplateProblem[] = []
  for (const field of parseFormdown(source).forms) {
    const relation = field.relation
    if (!relation) continue
    if (relation.type === 'many-to-many') problems.push({ kind: 'many-to-many', field: field.name, target: relation.target })
    else if (!present.has(relation.target)) problems.push({ kind: 'unknown-reference', field: field.name, target: relation.target })
  }
  return problems
}

/** Text that, put in place of the source from `start` to `end`, makes it what it looks meant to be. */
export interface SourceFix {
  text: string
  start: number
  end: number
}

export function templateProblems(source: string): TemplateProblem[] {
  const parsed = parseFormdown(source)
  const problems: TemplateProblem[] = (parsed.diagnostics ?? [])
    .filter((d) => d.code.startsWith('front-matter-') && d.severity === 'error')
    .map((d) => ({ kind: 'front-matter', detail: d.message }))
  const names = parsed.forms.map((f) => f.name)
  // The parser says where each repeat of a name is (the lines of the source, front matter included).
  const repeats = new Map<string, number[]>()
  for (const d of parsed.diagnostics ?? []) {
    if (d.code !== 'duplicate-field-name' || d.field === undefined) continue
    repeats.set(d.field, [...(repeats.get(d.field) ?? []), ...(d.span ? [d.span.line] : [])])
  }
  for (const [name, lines] of repeats) problems.push({ kind: 'duplicate-field', name, lines })
  // What the parser could not read or resolve: a condition naming no field of the form, a condition that is not
  // one, a line shaped like a field that is not.
  for (const d of parsed.diagnostics ?? []) {
    if (d.code === 'condition-unknown-field' && d.field !== undefined && d.related !== undefined) {
      problems.push({ kind: 'unknown-condition', field: d.field, name: d.related })
    }
    if (d.code === 'invalid-condition' && d.field !== undefined) problems.push({ kind: 'invalid-condition', field: d.field })
    if (d.code === 'compute-unknown-field' && d.field !== undefined && d.related !== undefined) {
      problems.push({ kind: 'unknown-compute', field: d.field, name: d.related })
    }
    if (d.code === 'invalid-compute' && d.field !== undefined) problems.push({ kind: 'invalid-compute', field: d.field })
    if (d.code === 'unrecognized-field' && d.field !== undefined)
      problems.push({
        kind: 'unrecognized-field',
        name: d.field,
        line: d.span?.line,
        ...(d.fix !== undefined && d.span && { fix: { text: d.fix, start: d.span.start, end: d.span.end } }),
      })
  }
  const lowline = parsed.frontMatter?.data.lowline
  const suggest = typeof lowline === 'object' && lowline !== null ? (lowline as { suggest?: unknown }).suggest : undefined
  for (const name of Array.isArray(suggest) ? suggest : []) {
    if (!names.includes(String(name))) problems.push({ kind: 'unknown-suggest', name: String(name) })
  }
  const judged = suggestFields(parsed.frontMatter?.data, parsed.forms, saidOf(parsed.forms))
  problems.push(...readPrior(parsed.frontMatter?.data, judged).problems)
  problems.push(...readLearnFrom(parsed.frontMatter?.data, judged).problems)
  return problems
}
