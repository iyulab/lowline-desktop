// What the sidecar gets to see of the vault: templates as field lists, documents as values.
// The UI parses (Formdown lives here); the sidecar projects. Neither re-reads the other's work.

import { getSchema, parseFormdown, type FieldSuggest, type FormDownSchema } from '@formdown/core'
import { documentFrontMatter, holdsValue, readLearnFrom, readPrior, saidOf, suggestFields, templateInfo } from './documents.js'
import { documentId } from './identity.js'
import { templateId } from './template-revision.js'
import type { SuggestionEvent } from './events.js'

export interface TemplateField {
  name: string
  /** What the form shows for the field; the table's column heading. */
  label: string
  /** The Formdown field type (`text`, `select`, `checkbox`, …). */
  type: string
  /** A checkbox with options: its value is a list. */
  multiple: boolean
  /** A choice field's option values (select, radio, checkbox group) — what a document holds; empty for any other field. */
  options: string[]
  /** What the form shows for an option whose text differs from its value (`value=Label`), by value. */
  optionLabels?: Record<string, string>
  /**
   * The id of the template whose documents the field's value names (`@고객 -> customer: [select]`): its value
   * is one of those documents' ids. Absent for a field that refers to none.
   */
  reference?: string
  /**
   * Set when a person types the field's value out — one value of a text kind (`text`, `textarea`, `email`, `tel`, `url`,
   * `search`), with no choices to pick from — rather than picks, checks or enters it as a number or date: a change to it
   * is typing, asked about with what has been typed so far. Absent for any other field.
   */
  typed?: true
  /**
   * What the field says of suggesting its value beyond being judged (Formdown's `suggest:*`), for the sidecar's engine:
   * `confirm` — suggested but only a person puts the value in; `evidence: false` — no clue for the other fields; the
   * field its choices depend on; values never to miss; the group of fields it is settled together with. Absent when it
   * says none of these.
   */
  suggest?: FieldSuggestion
}

/** The parts of a field's `suggest:*` attributes the sidecar's engine acts on beyond whether it is judged. */
export interface FieldSuggestion {
  policy?: 'confirm'
  evidence?: boolean
  parent?: string
  mustCatch?: string[]
  together?: string
}

/** What of a field's `suggest:*` attributes the sidecar acts on beyond `role`, `coarse` and `policy=off`, or undefined. */
function suggestionOf(said: FieldSuggest | undefined): FieldSuggestion | undefined {
  if (!said) return undefined
  const kept: FieldSuggestion = {
    ...(said.policy === 'confirm' && { policy: 'confirm' as const }),
    ...(said.evidence !== undefined && { evidence: said.evidence }),
    ...(said.parent !== undefined && { parent: said.parent }),
    ...(said.mustCatch?.length && { mustCatch: [...said.mustCatch] }),
    ...(said.together !== undefined && { together: said.together }),
  }
  return Object.keys(kept).length > 0 ? kept : undefined
}

export interface TemplateSnapshot {
  ref: string
  fields: TemplateField[]
  /** Judgment fields the template's author turned suggestions on for (front matter `lowline.suggest`). */
  suggest: string[]
  /**
   * For judgment fields whose values name a broader class in their leading characters — the chapter of a fault code —
   * how many characters (front matter `lowline.coarse`): where the value cannot be suggested, its class may be.
   * Absent when the template names none.
   */
  coarse?: Record<string, number>
  /**
   * The fields that say what one of the template's documents means (front matter `lowline.describe`, in the order
   * listed) — shown beside the document where a reference field offers it, as a code list's definition is read beside
   * its code. Absent when the template names none of its fields.
   */
  describe?: string[]
  /**
   * For judgment fields the template carries a prior for (front matter `lowline.prior`, see `readPrior`): thresholds
   * measured on records kept elsewhere, in the engine's own shape, answering the field until its own thresholds stand —
   * its promises said with where they were measured. Absent when the template carries none it can hand on.
   */
  prior?: Record<string, Record<string, unknown>>
  /**
   * For judgment fields whose values came to mean something else (front matter `lowline.learn-from`, see `readLearnFrom`):
   * the revision they are learned from. The UI's to read — it marks what an earlier revision wrote (`unlearned`).
   */
  learnFrom?: Record<string, string>
  /**
   * formdown's schema of exactly `fields`, in their order (`getSchema`): what the sidecar declares the template's columns
   * from — their types and headings — through Formbase's formdown adapter, so formdown's types have one reading.
   */
  schema: FormDownSchema
}

export interface DocumentSnapshot {
  path: string
  /** What the document is known by (`identity.ts`): what suggestions learned and events recorded are about. */
  id: string
  template: string
  values: Record<string, unknown>
  /** When the file was last saved (ms since the epoch): its values were last confirmed then. */
  modified?: number
  /**
   * The revision its file names (`id@version`) when that is not the template's revision now — `template` is always the
   * revision now (template-revision.ts). Absent when they are the same.
   */
  writtenWith?: string
  /**
   * A sync client left a conflict copy of it: its values are not confirmed until the person settles
   * which to keep. It stays in the table; suggestions do not learn from it.
   */
  conflicted?: boolean
  /**
   * Its front matter has no id: the app has never saved it — another program wrote it, or it was made before
   * documents had ids. Its judgment values are learned from all the same, though no one may have confirmed them.
   */
  outside?: boolean
  /**
   * Its fields holding a value another program wrote as a suggestion (`lowline.proposed`): the value stays in the
   * document and the table, but suggestions do not learn from it, and the field is not settled until a person decides it.
   */
  proposed?: string[]
  /**
   * Its judgment fields whose template learns them from a later revision than the one the document was written with
   * (`lowline.learn-from`): the value stays in the document and the table, but suggestions neither learn it nor count it.
   */
  unlearned?: string[]
  /**
   * What other documents wrote for it before they named it by its id (`lowline.known-as`): a reference field holding one
   * of these names it (references.ts). The UI's to read — the sidecar is handed the ids.
   */
  knownAs?: string[]
}

export interface VaultSnapshot {
  templates: TemplateSnapshot[]
  documents: DocumentSnapshot[]
  /** What people did with suggestions, from every device's event file. */
  events: SuggestionEvent[]
}

/** The field types whose value a person types out, rather than picks, checks or enters as a number or date. */
const TYPED_TYPES = new Set(['text', 'textarea', 'email', 'tel', 'url', 'search'])

/** A template's reference and fields in template order. Throws `TemplateError` if it has no identity. */
export function templateSnapshot(source: string): TemplateSnapshot {
  const { ref } = templateInfo(source)
  const parsed = parseFormdown(source)
  // A document holds one value per field name, so a name used twice in the source is one field — as it
  // first appears. The template page says the name is used twice; the projection and suggestions go on.
  const seen = new Set<string>()
  const unique = parsed.forms.filter((f) => !seen.has(f.name) && seen.add(f.name))
  const fields = unique.map((f) => {
    const choices = ['select', 'radio', 'checkbox'].includes(f.type) ? (f.options ?? []) : []
    const labelled = choices.filter((o) => o.label !== undefined)
    return {
    name: f.name,
    label: f.label ?? f.name,
    type: f.type,
    multiple: f.type === 'checkbox' && choices.length > 0,
    options: choices.map((o) => o.value),
    ...(labelled.length > 0 ? { optionLabels: Object.fromEntries(labelled.map((o) => [o.value, o.label!])) } : {}),
    // One document of another template (`->`); many to many (`<->`) is not read yet.
    ...(f.relation?.type === 'fk' ? { reference: f.relation.target } : {}),
    ...(choices.length === 0 && TYPED_TYPES.has(f.type) ? { typed: true as const } : {}),
    ...(suggestionOf(f.suggest) ? { suggest: suggestionOf(f.suggest) } : {}),
    }
  })
  const said = saidOf(unique)
  const suggest = suggestFields(parsed.frontMatter?.data, fields, said)
  const coarse = coarseFields(parsed.frontMatter?.data, fields, suggest, said)
  const describe = describeFields(parsed.frontMatter?.data, fields)
  const { prior } = readPrior(parsed.frontMatter?.data, suggest)
  const { learnFrom } = readLearnFrom(parsed.frontMatter?.data, suggest)
  const schema = getSchema({ ...parsed, forms: unique })
  return {
    ref, fields, suggest, ...(coarse ? { coarse } : {}), ...(describe ? { describe } : {}), ...(prior ? { prior } : {}),
    ...(learnFrom ? { learnFrom } : {}), schema,
  }
}

/**
 * A column a template's documents can be counted by: one of its fields, or — through `via`, a field of it naming one
 * document of another template — a field of that document, named `<field>.<its field>` and labelled the same way.
 */
export interface CountColumn extends TemplateField {
  via?: string
}

/**
 * The columns `template`'s documents can be counted by, as the sidecar counts them: its fields, then for each field
 * naming one document of a template in `templates`, that template's fields — not its own references: one step.
 */
export function countColumns(template: TemplateSnapshot, templates: readonly TemplateSnapshot[]): CountColumn[] {
  const byId = new Map(templates.map((t) => [templateId(t.ref), t]))
  return [
    ...template.fields,
    ...template.fields.flatMap((f) => {
      const target = !f.multiple && f.reference ? byId.get(f.reference) : undefined
      return (target?.fields ?? [])
        .filter((g) => !g.reference)
        .map((g) => ({ ...g, name: `${f.name}.${g.name}`, label: `${f.label}.${g.label}`, via: f.name }))
    }),
  ]
}

/**
 * The other templates whose documents refer to `template`'s — inspections naming their business — each with the
 * fields that do: what a question about a business can count ("the businesses inspected most"). One field naming one
 * document each, as `countColumns` follows them; in the vault's order.
 */
export function referringTemplates(template: TemplateSnapshot, templates: readonly TemplateSnapshot[]): { template: TemplateSnapshot; via: string[] }[] {
  const id = templateId(template.ref)
  return templates.flatMap((t) => {
    const via = t.fields.filter((f) => !f.multiple && f.reference === id).map((f) => f.name)
    return templateId(t.ref) !== id && via.length > 0 ? [{ template: t, via }] : []
  })
}

/**
 * The templates the vault's fields refer to, by id: a template is one whose documents are what other
 * documents are about (a customer, an item) because a field says so — nothing marks it otherwise. Only
 * templates in the vault count.
 */
export function referenceTargets(templates: readonly TemplateSnapshot[]): Set<string> {
  const present = new Set(templates.map((t) => templateId(t.ref)))
  return new Set(templates.flatMap((t) => t.fields.flatMap((f) => (f.reference && present.has(f.reference) ? [f.reference] : []))))
}

/** The fields a template source turns suggestions on for (see `templateSnapshot`) — empty while it does not parse. */
export function judgedFields(source: string): string[] {
  try {
    const parsed = parseFormdown(source)
    return suggestFields(parsed.frontMatter?.data, parsed.forms.map((f) => ({ name: f.name })), saidOf(parsed.forms))
  } catch {
    return []
  }
}

/**
 * The judgment fields of `source` that no other field can tell apart: every other field is kept out of the clues
 * (`suggest:evidence=false`), or there is no other field. The engine settles a field by the values its documents hold
 * beside it, so for such a field it has nothing to go on before a person types into it.
 */
export function judgedWithoutClues(source: string): string[] {
  try {
    const parsed = parseFormdown(source)
    const forms = parsed.forms.filter((f, i, all) => all.findIndex((g) => g.name === f.name) === i)
    const clues = forms.filter((f) => f.suggest?.evidence !== false).map((f) => f.name)
    return judgedFields(source).filter((field) => !clues.some((clue) => clue !== field))
  } catch {
    return []
  }
}

/**
 * How many leading characters name the class of a judgment field's values, by field — as the field says with Formdown's
 * `suggest:coarse`, or else as the template's front matter says under `lowline.coarse` — or undefined when none is
 * named. Only a judgment field taking one value, and a whole number of characters from one, count; anything else is
 * ignored.
 */
function coarseFields(
  data: Record<string, unknown> | undefined,
  fields: TemplateField[],
  suggest: string[],
  said: ReadonlyMap<string, FieldSuggest>,
): Record<string, number> | undefined {
  const lowline = data?.lowline
  const named = typeof lowline === 'object' && lowline !== null ? (lowline as { coarse?: unknown }).coarse : undefined
  const listed = typeof named === 'object' && named !== null && !Array.isArray(named) ? (named as Record<string, unknown>) : {}
  const counts = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1
  const coarse = fields
    .filter((f) => !f.multiple && suggest.includes(f.name))
    .flatMap((f) => {
      const n = said.get(f.name)?.coarse ?? listed[f.name]
      return counts(n) ? [[f.name, n] as const] : []
    })
  return coarse.length > 0 ? Object.fromEntries(coarse) : undefined
}

/**
 * The fields the template's front matter names under `lowline.describe` as saying what a document means, in that order,
 * each once — or undefined when it names none of its fields. A name that is not one of its fields is ignored.
 */
function describeFields(data: Record<string, unknown> | undefined, fields: TemplateField[]): string[] | undefined {
  const lowline = data?.lowline
  const named = typeof lowline === 'object' && lowline !== null ? (lowline as { describe?: unknown }).describe : undefined
  const listed = typeof named === 'string' ? [named] : Array.isArray(named) ? named : []
  const describe = [...new Set(listed.filter((n): n is string => typeof n === 'string' && fields.some((f) => f.name === n)))]
  return describe.length > 0 ? describe : undefined
}

/** A document's template and values, or undefined when it names no template. */
export function documentSnapshot(path: string, source: string, modified?: number): DocumentSnapshot | undefined {
  const { template, id, values, proposed, knownAs } = documentFrontMatter(source)
  if (!template) return undefined
  // A mark on a field holding no value says nothing.
  const marked = Object.keys(proposed ?? {}).filter((f) => holdsValue(values[f]))
  return {
    path,
    id: documentId(path, id),
    template,
    values,
    ...(modified ? { modified } : {}),
    ...(id ? {} : { outside: true }),
    ...(marked.length > 0 ? { proposed: marked } : {}),
    ...(knownAs ? { knownAs } : {}),
  }
}

/**
 * Counts of a template's documents per value of some fields, the largest first (of a tie, a blank value last) — each
 * with the vault paths of the documents it is made of, read with the count.
 */
/**
 * Counts of a template's documents per value of `groupBy`, each with the documents it is made of — and, when `sum` names
 * a number field, what it adds up to over each group: `total` exact (null when none of them has a value — not 0) and
 * `counted`, how many of them have one.
 */
export interface AggregateAnswer {
  template: string
  groupBy: string[]
  groups: { key: Record<string, unknown>; count: number; evidence: string[]; sum: { total: number | null; counted: number } | null }[]
  sum: string | null
}

export interface ProjectionTable {
  template: string
  columns: { name: string; type: string }[]
  rows: { path: string; values: Record<string, unknown> }[]
}

/** What an ingest changed in the sidecar's projection cache. */
export interface IngestResult {
  appended: number
  retired: number
  projections: string[]
  /**
   * Documents no table shows, under the template each names: `template-missing` — the vault has no such template (they are
   * among the documents of no template); `unmapped` — a value its table cannot hold kept it out. `reason` is the
   * projection's own, in English.
   */
  skipped: { template: string; path: string; kind: 'template-missing' | 'unmapped'; reason: string }[]
  /** Fields a row leaves empty because their value could not be read as the field's type. */
  skippedFields: { template: string; path: string; field: string; reason: string }[]
}

/**
 * A cell as text: lists joined, booleans as a check or a cross, missing values empty — a box someone
 * left unchecked is an answer, and reads differently from a field nobody has filled in.
 */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'boolean') return value ? '✓' : '✗'
  if (Array.isArray(value)) return value.join(', ')
  return String(value)
}

/**
 * One condition on a template's table, answered by the sidecar from the projection: `column` is a field's
 * name, or `$path` for the document's vault path (its name); `contains` matches text ignoring case,
 * `atLeast`/`atMost` bound a number or date field, both included, and `empty` matches a field left blank
 * (its `value` is not read).
 */
export interface ColumnFilter {
  column: string
  op: 'contains' | 'equal' | 'atLeast' | 'atMost' | 'empty'
  value: string
}

/** Field types the projection keeps as dates: their filters are ranges, not text. */
export const DATE_TYPES: readonly string[] = ['date', 'datetime-local']

/** The column that carries a document's vault path. */
export const PATH_COLUMN = '$path'

/** How a judgment field's suggestions have fared, decision by decision. */
export interface FieldCurve {
  template: string
  field: string
  accepted: number
  corrected: number
  rejected: number
  /** After the nth decision, the share of the latest ones (up to a window) that were right. */
  points: { n: number; at: string; rate: number }[]
  /**
   * The decisions split by where each suggestion came from (`key` · `memory`, as {@link Suggestion.mode}), in that
   * order — each source promises the target on its own, so each is read apart. Decisions recorded without a source
   * are only in the totals.
   */
  bySource?: { source: string; decided: number; accepted: number }[] | null
  /**
   * The field's saved documents replayed in the order they were saved, each asked of the ones before it for a
   * value settled alongside its observed values: the share of lookups that got a suggestion and the share of those
   * that were right, at the strength the replay chose. Absent until the history is long enough to choose one from.
   * `dependsOn` names the fields the replay chose for the suggestions to rest on, when resting on them alone was
   * suggested more often at the same precision; absent or null when every value filled in counts. `promise` is what to
   * expect of the next suggestions at least: the precision of those among the latest `promiseOver` documents (of the
   * whole replay when they are too few to rest on), lowered to what the `promiseAnswered` answers it rests on can vouch
   * for — a floor, not a forecast.
   */
  replay?: {
    threshold: number
    precision: number
    promise: number
    promiseAnswered: number
    promiseOver: number
    answerRate: number
    answered: number
    lookups: number
    dependsOn?: string[] | null
  } | null
  /**
   * Why there is no replay: `few` confirmed documents to choose a strength from, the replay still `pending`, or
   * `below-target` — no strength was right often enough, so nothing is offered for the field.
   */
  whyNoReplay?: 'few' | 'pending' | 'below-target' | null
  /**
   * With `below-target`, how close the replay came: at the most precise strength that still gathered enough
   * answers, the share of them that were right, against the target. It can reach the target and the field still
   * not be offered, when a band of answers within it falls short.
   */
  closest?: { precision: number; answerRate: number; answered: number; lookups: number; target: number } | null
  /**
   * For a field whose value is typed out, once its replay has run: its saved documents typed from their start, for
   * each number of characters typed a strength was chosen for — of the documents the suggestion before did not get
   * right and long enough to type that far, the share that got a suggestion and the share of those that were right.
   * Empty when no number of characters reached the target; absent or null for a field whose value is picked.
   */
  typing?: TypedReplay[] | null
  /**
   * For a field whose template names a class (`lowline.coarse`), once a strength was chosen for the class: of the
   * documents whose value the replay left unsuggested, the share given a class and the share of those right, with what
   * to expect next as for `replay`. Absent or null otherwise.
   */
  coarse?: { threshold: number; precision: number; promise: number; promiseAnswered: number; promiseOver: number; answerRate: number; answered: number; lookups: number } | null
  /**
   * Once a strength was chosen for similar records: of the documents values settled alongside left unsuggested, the share
   * a similar record answered and the share of those right, with what to expect next as for `replay`. `offered`: whether
   * the field is offered their values — only once that promise rests on at least `offeredFrom` answers. Absent or null
   * otherwise.
   */
  /**
   * The field's history has grown or shrunk by a tenth since its strengths were chosen, and they are being chosen again:
   * what `replay`, `similar` and the rest say is from before until they are.
   */
  rechoosing: boolean
  /**
   * What the field's precision was counted on when its strengths were last chosen: `checks` of its documents settled it
   * while its suggestion was held back to check it (one in `1 / rate`), and until `countOnFrom` have, every value a person
   * settled counts (`settled`) — after, only values entered with nothing in view and checks (`unprompted`). Absent or null
   * until its strengths were first chosen.
   */
  counting?: { counting: 'settled' | 'unprompted'; checks: number; countOnFrom: number; rate: number } | null
  /**
   * The prior the field is answered from while its own strengths do not stand (the template's `lowline.prior`): where it
   * was measured, on how many settled records, and the precision it promises for values settled alongside — or, in
   * `refused`, why the template's prior could not be used (`scale`: measured on another score scale than the engine's ·
   * `does-not-fit`: keyed on fields the template does not have · `unreadable`), the rest then empty. Absent when the template carries none for it.
   */
  prior?: { source?: string | null; records: number; promise?: number | null; refused?: 'scale' | 'does-not-fit' | 'unreadable' | null } | null
  /**
   * Of the field's last `judged` suggestions that were taken, changed, or held back and checked, only `right` were right —
   * far under the `target` its strengths are chosen for. Absent or null says nothing: the field may be doing well, or have
   * too few to judge.
   */
  unkept?: { right: number; judged: number; target: number } | null
  similar?: {
    threshold: number
    precision: number
    promise: number
    promiseAnswered: number
    promiseOver: number
    answerRate: number
    answered: number
    lookups: number
    offered: boolean
    offeredFrom: number
  } | null
}

export interface TypedReplay {
  characters: number
  threshold: number
  precision: number
  answerRate: number
  answered: number
  lookups: number
}

/**
 * Why a judgment field got no suggestion: `no-history` — nothing confirmed yet; `below-target` — the values settled
 * alongside the observed ones have not yet shown, replaying its history, that they are right often enough;
 * `undecided` — they have, and this document's observed values settle none; `must-catch` — a value the field must not
 * miss was settled before alongside one of them.
 */
export type Abstention = 'no-history' | 'below-target' | 'undecided' | 'must-catch' | 'together' | 'checked-together'

/** A document found by the words of its values: where it is, its template, its matching text, how well it matched. */
export interface CaseHit {
  path: string
  template: string
  /** The document's values, one per line, as the index holds them. */
  text: string
  /** A sync client kept another device's edit of it as a copy beside it. */
  conflicted: boolean
  score: number
}

export interface Suggestion {
  /** The suggested value; null when there is none to offer. */
  value: string | null
  /**
   * `key`: settled alongside a value this document has · `coarse`: not the value but its class — its leading characters,
   * as the template's `lowline.coarse` counts them — kept to the same promise · `memory`: the value a similar document
   * confirmed, where none settled alongside answered — only on a field whose replay of similar documents kept the target
   * over enough answers · `abstain` · `rejected` · `proposed`: the value another program wrote into the document as a
   * suggestion (`lowline.proposed` — the app's own, never the sidecar's) · `check`: no value — the field was drawn to check
   * it, and the value it would be shown is held back (`held`) so that what the person enters counts as entered with
   * nothing in view.
   */
  mode: 'key' | 'coarse' | 'memory' | 'abstain' | 'rejected' | 'proposed' | 'check'
  /**
   * What it rests on: the other field's value (`부서: 영업`) — for a similar document's value, that document's id — or, for a
   * proposed value, who wrote it (empty: unsaid).
   */
  source: string | null
  /** Why there is none, when `value` is null and the field was asked (`abstain`). */
  reason?: Abstention | null
  /** For `check`: the chance the field was drawn with. */
  probability?: number | null
  /** For `check`: the value held back — recorded with what the person enters, never shown. */
  held?: string | null
  /**
   * The precision the layer that gave the value promised when it was shown (for a `check`, the value held back) —
   * recorded with the event; absent when the engine reported none.
   */
  promise?: number | null
  /**
   * Where that promise was measured when it is a prior's — records kept elsewhere, a sample's, that the template carries
   * under `lowline.prior` — not the field's own; absent or null otherwise.
   */
  prior?: string | null
  /**
   * For `abstain` for want of history or of a shown precision (`no-history`, `below-target`, `undecided`): how many of the
   * template's documents confirmed the field, as the sidecar counted them for the reason.
   */
  confirmed?: number | null
  /** For `abstain` for want of history or of a shown precision (`no-history`, `below-target`): what a suggestion waits for. */
  replay?: AbstainReplay | null
}

/**
 * What a judgment field's values settled alongside wait for: the documents settled so far, replayed in order, must answer
 * at least `minimum` times and be right `target` of them. When the thresholds were last chosen (on `chosenOn` documents),
 * the most precise threshold that answered that often answered `answered` times, `precision` of them right — both null
 * when none answered that often, and `reached` then says how many answers the documents came to, as the minimum counts
 * them (null when none was found, or when that was not counted yet). A precision at the target with no suggestion: a band of those answers fell short. How
 * many documents it takes depends on what they hold, so it is said by these numbers, not by a count of documents.
 */
export interface AbstainReplay {
  minimum: number
  target: number
  chosenOn: number | null
  answered: number | null
  precision: number | null
  reached: number | null
}
