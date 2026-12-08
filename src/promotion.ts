// A text field whose values come back — the same customers typed into every visit — made a field that names documents:
// a template for what the values stand for, a document for each value, then the field itself. Documents written before
// are not touched; each new document says what they called it (`lowline.known-as`, references.ts). Where documents other
// fields name are already called by the values, the field is linked to those instead of a second set being made.

import { applyEdits, formatField, parseFormdown } from '@formdown/core'
import { nextVersion, revisionChanges, templateInfo, withVersion } from './documents.js'
import { judgedFields, type DocumentSnapshot } from './projection.js'
import { calledName, documentNames, knownDocuments } from './references.js'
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

/** A template whose documents other templates' fields name — customers, items. */
export interface ReferenceBase {
  id: string
  name: string
}

/** A text field whose values call documents of a template other fields name already. */
export interface LinkableField extends RepeatedField {
  base: ReferenceBase
  /** How many of the values call one of its documents, and in how many documents they are. */
  called: { values: number; documents: number }
}

/** Values come back when this many of them are each in this many documents… */
const REPEATED_VALUES = 3
const REPEATED_DOCUMENTS = 3
/**
 * …and the field names things rather than sorting them when it holds this many different ones: with fewer, a field that
 * repeats is nearly always a choice — a result, a risk grade.
 */
const DIFFERENT_VALUES = 20
/**
 * A field is about the documents of a template when this many different values call one of them, in this share of the
 * documents that fill it in. Fewer values are words any two lists have in common — "other", "unknown".
 */
const CALLING_VALUES = 5
const CALLING_SHARE = 0.2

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
 * The template's one-line text fields that could name documents, with the values they hold. Not a judgment field (what
 * was learned about its values would be lost to ids), one worked out from others, one another field's condition compares
 * with a value, or one written inside a sentence, where a reference cannot be.
 */
function textFields(source: string, documents: readonly DocumentSnapshot[], fewest: number): RepeatedField[] {
  try {
    const { id } = templateInfo(source)
    const own = documents.filter((d) => templateId(d.template) === id)
    if (own.length < fewest) return []
    const { forms } = parseFormdown(source)
    const judged = new Set(judgedFields(source))
    const compared = new Set(forms.flatMap((f) => Object.values(f.conditions ?? {}).flatMap((c) => (c?.value !== undefined ? [c.field] : []))))
    return forms.flatMap((f) => {
      if (f.type !== 'text' || f.relation || f.compute || judged.has(f.name) || compared.has(f.name)) return []
      const values = heldValues(f.name, own)
      if (values.length < fewest) return []
      return asReference(source, f.name, 'x') === undefined ? [] : [{ field: f.name, label: f.label ?? f.name, values }]
    })
  } catch {
    return []
  }
}

/** The template's text fields whose values come back enough to be documents of their own. */
export function repeatedFields(source: string, documents: readonly DocumentSnapshot[]): RepeatedField[] {
  return textFields(source, documents, DIFFERENT_VALUES).filter((f) => f.values.filter((v) => v.documents >= REPEATED_DOCUMENTS).length >= REPEATED_VALUES)
}

/**
 * The template's text fields whose values call documents of one of `bases`, each with the base most of its documents call.
 * `bases` are templates fields name: any other template's documents are often called by a value of theirs — a visit by its
 * customer — and would pass for customers.
 */
export function linkableFields(source: string, documents: readonly DocumentSnapshot[], bases: readonly ReferenceBase[]): LinkableField[] {
  if (bases.length === 0) return []
  const fields = textFields(source, documents, CALLING_VALUES)
  if (fields.length === 0) return []
  const own = templateInfo(source).id
  const called = calledDocuments(documents)
  return fields.flatMap((field) => {
    const filled = countDocuments(field.values)
    const [best] = bases
      .filter((base) => base.id !== own)
      .map((base) => {
        const calling = field.values.filter((v) => called(base.id, v.text))
        return { base, called: { values: calling.length, documents: countDocuments(calling) } }
      })
      .filter((c) => c.called.values >= CALLING_VALUES && c.called.documents >= CALLING_SHARE * filled)
      .sort((a, b) => b.called.documents - a.called.documents)
    return best ? [{ ...field, ...best }] : []
  })
}

const countDocuments = (values: readonly HeldValue[]) => values.reduce((n, v) => n + v.documents, 0)

/** The document of a template a text calls: `known` when it says so itself, so the text is read as it already. */
export type CalledDocuments = (target: string, text: string) => { id: string; known: boolean } | undefined

/** Finds documents by id — in a field that named them before — by what they are known as, then by their names. */
export function calledDocuments(documents: readonly DocumentSnapshot[]): CalledDocuments {
  const known = knownDocuments(documents)
  const names = documentNames(documents)
  return (target, text) => {
    const id = names.nameOf(target, text) !== undefined ? text : known.idOf(target, text)
    if (id !== undefined) return { id, known: true }
    const named = names.idOf(target, text)
    return named === undefined ? undefined : { id: named, known: false }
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

/** What becomes of some of a field's texts: one document — made for them, or there already. */
export interface Entry {
  /** More than one once a person said they are the same. The first names a document made. */
  texts: HeldValue[]
  /** Left out: no document is made, and documents holding the text show it as missing. */
  out?: boolean
  /** The id of the document there is for it. */
  document?: string
  /** What that document is called, when a person linked it here though no text in the list calls it. */
  named?: string
  /** Nothing is left to write: its document is known as every one of the texts. */
  made?: boolean
  /** What a person put together in it. */
  parts?: Entry[]
}

export const entryDocuments = (e: Entry) => countDocuments(e.texts)

/**
 * A document per value — except where documents of `target` are already called by some: those are not made again, and
 * texts that call one of them stay together.
 */
export function entriesOf(values: readonly HeldValue[], target?: string, called?: CalledDocuments): Entry[] {
  const there = new Map<string, Entry>()
  const entries: Entry[] = []
  for (const value of values) {
    const found = target === undefined ? undefined : called?.(target, value.text)
    const same = found && there.get(found.id)
    if (same) {
      same.texts.push(value)
      same.made &&= found.known
      continue
    }
    const entry: Entry = { texts: [value], ...(found ? { document: found.id, made: found.known } : {}) }
    if (found) there.set(found.id, entry)
    entries.push(entry)
  }
  return entries
}

/** Whether `picked` can be one document: two that are there already cannot. */
export function canMerge(picked: Iterable<Entry>): boolean {
  return [...picked].filter((e) => e.document !== undefined).length < 2
}

/** `picked` as one document — the one there already, or else named by the first of them in the list — standing where it was. */
export function mergeEntries(entries: readonly Entry[], picked: ReadonlySet<Entry>): Entry[] {
  const chosen = entries.filter((e) => picked.has(e))
  if (chosen.length < 2 || !canMerge(chosen)) return [...entries]
  const into = chosen.find((e) => e.document !== undefined) ?? chosen[0]
  const together = [into, ...chosen.filter((e) => e !== into)]
  const merged: Entry = {
    texts: together.flatMap((e) => e.texts),
    ...(into.document !== undefined ? { document: into.document } : {}),
    ...(into.named !== undefined ? { named: into.named } : {}),
    parts: together.flatMap((e) => e.parts ?? [e]),
  }
  return entries.flatMap((e) => (e === into ? [merged] : picked.has(e) ? [] : [e]))
}

/** What a company's name ends with when it is written out in full, and is often left off. */
const COMPANY_FORMS = new Set(['inc', 'llc', 'ltd', 'limited', 'co', 'corp', 'corporation', 'company'])

/**
 * `text` without what two spellings of one name differ in: case, spaces, punctuation and the form of the company. What
 * tells two things apart stays — numbers are kept from running together (`1-2` is not `12`), and so are signs (`A+`).
 */
export function spelling(text: string): string {
  const words = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(?<=\d)[\p{P}\s]+(?=\d)/gu, '|')
    .replace(/\([주유]\)|^\s*(?:주식|유한)회사|(?:주식|유한)회사\s*$/g, ' ')
    .replace(/['’.]/g, '')
    .split(/[^\p{L}\p{M}\p{N}\p{S}#]+/u)
    .filter(Boolean)
  while (words.length > 1 && COMPANY_FORMS.has(words[words.length - 1])) words.pop()
  return words.join('')
}

/**
 * For the first in the list of entries that are spelled the same ({@link spelling}), the others — for a person to put
 * together in one go. Nothing for entries left out, and for two documents there already, which cannot be one.
 */
export function spelledAlike(entries: readonly Entry[]): Map<Entry, Entry[]> {
  const bySpelling = new Map<string, Set<Entry>>()
  for (const entry of entries) {
    if (entry.out) continue
    for (const { text } of entry.texts) {
      const key = spelling(text)
      if (key) bySpelling.set(key, (bySpelling.get(key) ?? new Set()).add(entry))
    }
  }
  const alike = new Map<Entry, Entry[]>()
  for (const [first, ...others] of bySpelling.values()) {
    if (others.length > 0 && !alike.has(first) && canMerge([first, ...others])) alike.set(first, others)
  }
  return alike
}

/** A document of the template a field is linked to, as a person knows it. */
export interface ThereDocument {
  id: string
  name: string
}

/** Finds the one document of `target` spelled as a text is ({@link spelling}), by its name or what it is known as. */
export function documentsSpelled(documents: readonly DocumentSnapshot[], target: string): (text: string) => ThereDocument | undefined {
  const bySpelling = new Map<string, Map<string, ThereDocument>>()
  for (const d of documents) {
    if (templateId(d.template) !== target) continue
    const name = calledName(d)
    for (const text of [name, ...(d.knownAs ?? [])]) {
      const key = spelling(text)
      if (key) bySpelling.set(key, (bySpelling.get(key) ?? new Map<string, ThereDocument>()).set(d.id, { id: d.id, name }))
    }
  }
  return (text) => {
    const found = bySpelling.get(spelling(text))
    return found?.size === 1 ? [...found.values()][0] : undefined
  }
}

/**
 * For entries with no document, the one there already that is spelled the same. Nothing for entries left out, for one whose
 * texts are spelled as different documents, and for those another entry is spelled as ({@link spelledAlike}): they are put
 * together first.
 */
export function spelledThere(entries: readonly Entry[], find: (text: string) => ThereDocument | undefined): Map<Entry, ThereDocument> {
  const together = new Set([...spelledAlike(entries)].flatMap(([first, others]) => [first, ...others]))
  const there = new Map<Entry, ThereDocument>()
  for (const entry of entries) {
    if (entry.out || entry.document !== undefined || together.has(entry)) continue
    const found = entry.texts.flatMap((t) => find(t.text) ?? [])
    if (found.length > 0 && found.every((d) => d.id === found[0].id)) there.set(entry, found[0])
  }
  return there
}

/** `entry` linked to `document` — put with the entry that has that document, when one does. {@link splitEntry} undoes it. */
export function linkEntry(entries: readonly Entry[], entry: Entry, document: ThereDocument): Entry[] {
  const has = entries.find((e) => e.document === document.id)
  if (has) return mergeEntries(entries, new Set([has, entry]))
  return entries.map((e) => (e === entry ? { texts: e.texts, document: document.id, named: document.name, parts: e.parts ?? [e] } : e))
}

/** A merged entry as what was put together in it again. */
export function splitEntry(entries: readonly Entry[], entry: Entry): Entry[] {
  return entries.flatMap((e) => (e === entry ? (e.parts ?? [e]) : [e]))
}
