// Asking the vault: what a model's reply says to count — read and checked against the template's fields by the sidecar
// (`QueryPlans`) — before the vault counts it. The model never writes a number: the counts, and the documents behind
// each, come from the vault's aggregate.

import { DATE_TYPES, type ColumnFilter, type TemplateField } from './projection.js'
import type { DocumentNames } from './references.js'
import { strings } from './strings.js'

/**
 * What to count: by which fields, of which documents, and how many of the largest counts to show (all when unset).
 * `of` is the template whose documents are counted when it is not the one asked about — one whose documents refer to
 * it, as inspections name their business. `sum` is a number field to add up over each count's documents too.
 */
export interface QueryPlan {
  groupBy: string[]
  filters: ColumnFilter[]
  top?: number
  of?: string
  sum?: string
}

/**
 * A template whose documents refer to the one asked about, as a question may count it: its reference, its name as the
 * vault shows it, its fields that name the asked template's documents, and the columns its documents are counted by
 * (`countColumns`).
 */
export interface ReferringCount {
  ref: string
  name: string
  via: readonly string[]
  columns: readonly TemplateField[]
}

/** What the reply asked for, checked: a plan to count — or why it is not one, in the app's terms. */
export type ReadPlan =
  | { plan: QueryPlan }
  | { unanswerable: string }
  | { problem: 'no-plan' }
  | { problem: 'unknown-template'; template: string }
  | { problem: 'unknown-field'; field: string }
  | { problem: 'bad-filter'; field: string }

/**
 * `plan` with each document a reference field is asked to equal named by its id: the reply names it as a person does,
 * and which document a name is belongs to the vault the app read (`names`). A name no document has, or two have, is
 * kept as said — it counts what the vault holds under it: none.
 */
export function namedDocuments(plan: QueryPlan, fields: readonly TemplateField[], names: DocumentNames): QueryPlan {
  const filters = plan.filters.map((f) => {
    const target = f.op === 'equal' ? fields.find((c) => c.name === f.column)?.reference : undefined
    const id = target ? names.idOf(target, f.value) : undefined
    return id ? { ...f, value: id } : f
  })
  return { ...plan, filters }
}

/**
 * Plans from what was known when the question went out — and, if that says the reply names a template that does not
 * exist, once more from `fresh()`: the vault read anew. "There is no such template" is a claim about the vault, and the
 * read it rests on is older than the time the model took to answer; a template made or renamed in between must not be
 * denied. Any other outcome is the first one's, and the vault is not read again for it.
 */
export async function planChecked<B>(basis: B, plan: (basis: B) => Promise<ReadPlan>, fresh: () => Promise<B>): Promise<{ read: ReadPlan; basis: B }> {
  const read = await plan(basis)
  if (!('problem' in read) || read.problem !== 'unknown-template') return { read, basis }
  const again = await fresh()
  return { read: await plan(again), basis: again }
}

/**
 * What `plan` counts, in words — which documents, by what, how many — shown with every answer, so a question the
 * model took the wrong way is seen for what was counted. Fields by their labels, choices by what the form shows; the
 * documents of another template by its name, `counted` (`fields` are then its columns).
 */
export function planWords(plan: QueryPlan, fields: readonly TemplateField[], names?: DocumentNames, counted?: string): string {
  const of = (name: string) => fields.find((f) => f.name === name)
  const label = (name: string) => of(name)?.label ?? name
  const shown = (name: string, value: string) => {
    const target = of(name)?.reference
    return (target && names?.nameOf(target, value)) || (of(name)?.optionLabels?.[value] ?? value)
  }
  // A field's lower and upper bounds are one range, said where the first of them is.
  const said: (string | { column: string; from?: string; to?: string })[] = []
  for (const f of plan.filters) {
    if (f.op === 'atLeast' || f.op === 'atMost') {
      let range = said.find((s) => typeof s !== 'string' && s.column === f.column) as { column: string; from?: string; to?: string } | undefined
      if (!range) said.push((range = { column: f.column }))
      if (f.op === 'atLeast') range.from = f.value
      else range.to = f.value
    } else if (f.op === 'equal') said.push(strings.queryEqual(label(f.column), shown(f.column, f.value)))
    else if (f.op === 'contains') said.push(strings.queryContains(label(f.column), f.value))
    else said.push(strings.queryEmpty(label(f.column)))
  }
  const words = said.map((s) =>
    typeof s === 'string' ? s : strings.queryBounds(label(s.column), s.from, s.to, DATE_TYPES.includes(of(s.column)?.type ?? '')),
  )
  if (words.length === 0) words.push(counted ? strings.queryAllOf(counted) : strings.queryAll)
  else if (counted) words.unshift(strings.queryOf(counted))
  if (plan.groupBy.length > 0) words.push(strings.queryBy(plan.groupBy.map(label)))
  if (plan.sum) words.push(strings.querySumOf(label(plan.sum)))
  if (plan.top) words.push(plan.sum ? strings.queryTopSum(plan.top) : strings.queryTop(plan.top))
  return words.join(' · ')
}
