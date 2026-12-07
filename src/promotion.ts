// A text field whose values come back — the same customers typed into every visit — made a field that names documents:
// a template for what the values stand for, a document for each value, then the field itself. Documents written before
// are not touched; each new document says what they called it (`lowline.known-as`, references.ts).

import { applyEdits, formatField, parseFormdown } from '@formdown/core'
import { nextVersion, revisionChanges, templateInfo, withVersion } from './documents.js'
import { judgedFields, type DocumentSnapshot } from './projection.js'
import type { KnownDocuments } from './references.js'
import { templateId } from './template-revision.js'

/** A value a field holds, as its documents write it, and how many of them do. */
export interface HeldValue {
  text: string
  documents: number
}

export interface RepeatedField {
  field: string
  label: string
  /** Every value the field holds, the most written first. */
  values: HeldValue[]
}

/** Values come back when this many of them are each in this many documents… */
const REPEATED_VALUES = 3
const REPEATED_DOCUMENTS = 3
/**
 * …and the field names things rather than sorting them when it holds this many different ones: with fewer, a field that
 * repeats is nearly always a choice — a result, a risk grade.
 */
const DIFFERENT_VALUES = 20

/** The values field `field` holds over `documents`, the most written first. */
function heldValues(field: string, documents: readonly DocumentSnapshot[]): HeldValue[] {
  const counts = new Map<string, number>()
  for (const { values } of documents) {
    const value = values[field]
    if (typeof value !== 'string' && typeof value !== 'number') continue
    const text = String(value).trim()
    if (text) counts.set(text, (counts.get(text) ?? 0) + 1)
  }
  return [...counts].map(([text, n]) => ({ text, documents: n })).sort((a, b) => b.documents - a.documents || a.text.localeCompare(b.text, 'ko'))
}

/**
 * The template's one-line text fields whose values come back enough to be documents of their own. Not a judgment field
 * (what was learned about its values would be lost to ids), one worked out from others, one another field's condition
 * compares with a value, or one written inside a sentence, where a reference cannot be.
 */
export function repeatedFields(source: string, documents: readonly DocumentSnapshot[]): RepeatedField[] {
  try {
    const { id } = templateInfo(source)
    const own = documents.filter((d) => templateId(d.template) === id)
    if (own.length < DIFFERENT_VALUES) return []
    const { forms } = parseFormdown(source)
    const judged = new Set(judgedFields(source))
    const compared = new Set(forms.flatMap((f) => Object.values(f.conditions ?? {}).flatMap((c) => (c?.value !== undefined ? [c.field] : []))))
    return forms.flatMap((f) => {
      if (f.type !== 'text' || f.relation || f.compute || judged.has(f.name) || compared.has(f.name)) return []
      const values = heldValues(f.name, own)
      if (values.length < DIFFERENT_VALUES || values.filter((v) => v.documents >= REPEATED_DOCUMENTS).length < REPEATED_VALUES) return []
      return asReference(source, f.name, 'x') === undefined ? [] : [{ field: f.name, label: f.label ?? f.name, values }]
    })
  } catch {
    return []
  }
}

/** What says how a text is typed, which a choice has no use for. */
const TYPING_ATTRIBUTES = ['maxlength', 'minlength', 'size', 'list', 'autocomplete', 'inputmode', 'spellcheck', 'form']

/**
 * `source` with text field `field` naming one document of template `target`; its label, whether it is required and what it
 * says of suggestions stay. A field alone on its line after its label (`고객: ___@고객`) becomes a block field with that
 * label. Undefined when it cannot: no such field, its name used twice, or other text on its line — a reference is a block
 * field in Formdown.
 */
export function asReference(source: string, field: string, target: string): string | undefined {
  const named = parseFormdown(source).forms.filter((f) => f.name === field)
  const [form] = named
  if (named.length !== 1 || !form.span) return undefined
  let { start, end } = form.span
  let label = form.label
  if (form.inline) {
    const lineStart = source.lastIndexOf('\n', start - 1) + 1
    const lineEnd = /\r?\n|$/.exec(source.slice(end))!.index + end
    const before = /^[ \t]*(?:([^_@:*|>#-][^_@:|]*?)[ \t]*:)?[ \t]*$/.exec(source.slice(lineStart, start))
    if (!before || source.slice(end, lineEnd).trim()) return undefined
    if (before[1] && label === form.name) label = before[1]
    start = lineStart
    end = lineEnd
  }
  const attributes = Object.fromEntries(Object.entries(form.attributes ?? {}).filter(([name]) => !TYPING_ATTRIBUTES.includes(name)))
  const text = formatField({
    name: form.name,
    type: 'select',
    label,
    relation: { type: 'fk', target },
    attributes,
    ...(form.required ? { required: true } : {}),
    ...(form.description ? { description: form.description } : {}),
    ...(form.conditions ? { conditions: form.conditions } : {}),
    ...(form.suggest ? { suggest: form.suggest } : {}),
  })
  return applyEdits(source, [{ start, end, text }])
}

/** The template as it is saved once `field` names documents of `target`: the next revision, when it has one to count to. */
export function promotedTemplate(source: string, field: string, target: string, documents: readonly DocumentSnapshot[]): string | undefined {
  const changed = asReference(source, field, target)
  if (changed === undefined) return undefined
  const next = revisionChanges(source, changed, documents).length > 0 ? nextVersion(templateInfo(source).version) : undefined
  return next ? withVersion(changed, next) : changed
}

/** The id of a template a person named `name`: the name with what an id cannot hold taken out, and a number when taken. */
export function templateIdFor(name: string, taken: ReadonlySet<string>): string {
  const id = baseId(name)
  if (!taken.has(id)) return id
  let n = 2
  while (taken.has(`${id}-${n}`)) n++
  return `${id}-${n}`
}

/** Whether `id` is one `templateIdFor` gives a template named `name`, numbered or not. */
export function isIdFor(id: string, name: string): boolean {
  const base = baseId(name)
  return id === base || (id.startsWith(`${base}-`) && /^\d+$/.test(id.slice(base.length + 1)))
}

/** `name` as a template id a field can refer to: letters, digits and `-` `_`, not starting with a digit. */
export function baseId(name: string): string {
  const id = name
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}_]+/gu, '-')
    .replace(/^[-\d]+|-+$/gu, '')
  return id || 'reference'
}

/** A document to make: the texts it is known as — more than one once a person said they are the same — or one made. */
export interface Entry {
  /** The first names it. */
  texts: HeldValue[]
  /** Left out: no document is made, and documents holding the text show it as missing. */
  out?: boolean
  made?: boolean
}

export const entryDocuments = (e: Entry) => e.texts.reduce((n, t) => n + t.documents, 0)

/**
 * A document per value — except where documents of `target` are already known as some: made by a run that was stopped,
 * they are not made again, and texts one of them is known as stay together.
 */
export function entriesOf(values: readonly HeldValue[], target?: string, known?: KnownDocuments): Entry[] {
  const made = new Map<string, Entry>()
  const entries: Entry[] = []
  for (const value of values) {
    const id = target !== undefined ? known?.idOf(target, value.text) : undefined
    const there = id === undefined ? undefined : made.get(id)
    if (there) {
      there.texts.push(value)
      continue
    }
    const entry: Entry = { texts: [value], ...(id !== undefined ? { made: true } : {}) }
    if (id !== undefined) made.set(id, entry)
    entries.push(entry)
  }
  return entries
}

/** `picked` as one document, named by the first of them in the list and standing where it was. */
export function mergeEntries(entries: readonly Entry[], picked: ReadonlySet<Entry>): Entry[] {
  const [into, ...rest] = entries.filter((e) => picked.has(e))
  if (rest.length === 0) return [...entries]
  const merged: Entry = { texts: [into, ...rest].flatMap((e) => e.texts) }
  return entries.flatMap((e) => (e === into ? [merged] : picked.has(e) ? [] : [e]))
}

/** A merged entry as a document per text again. */
export function splitEntry(entries: readonly Entry[], entry: Entry): Entry[] {
  return entries.flatMap((e) => (e === entry ? e.texts.map((text) => ({ texts: [text] })) : [e]))
}
