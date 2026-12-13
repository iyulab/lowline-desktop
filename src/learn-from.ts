/**
 * Learning a field anew from a template's next revision (front matter `lowline.learn-from`): when a judgment
 * field's values came to mean something else, the template says from which revision it is learned. What earlier
 * revisions wrote keeps its value but is neither learned nor counted — the files stay as they are, and the line is all
 * there is to it: taken out, the field is learned from every revision again.
 */
import { readFrontMatter, updateFrontMatter } from '@formdown/core'
import { holdsValue, nextVersion, templateInfo, withVersion } from './documents.js'

/**
 * The template raised to its next revision, learning `field` from it — or undefined when its revision is not a whole
 * number, so there is no next one to offer (the person writes the revision and the line in the source).
 */
export function learnFromNext(templateSource: string, field: string): { version: string; source: string } | undefined {
  const version = nextVersion(templateInfo(templateSource).version)
  if (version === undefined) return undefined
  const raised = withVersion(templateSource, version)
  const data = readFrontMatter(raised)?.frontMatter.data ?? {}
  const lowline = typeof data.lowline === 'object' && data.lowline !== null ? (data.lowline as Record<string, unknown>) : {}
  const named = lowline['learn-from']
  const learnFrom = typeof named === 'object' && named !== null && !Array.isArray(named) ? (named as Record<string, unknown>) : {}
  return { version, source: updateFrontMatter(raised, { lowline: { ...lowline, 'learn-from': { ...learnFrom, [field]: Number(version) } } }) }
}

interface Written {
  template: string
  values: Record<string, unknown>
  unlearned?: string[]
}

/** How many of a template's documents hold a value in `field` — what learning it from the next revision leaves out. */
export function holding(template: string, field: string, documents: readonly Written[]): number {
  return documents.filter((d) => d.template === template && holdsValue(d.values[field])).length
}

/** Of a template's documents holding a value in `field`, how many it is learned from and how many it is not. */
export function learnedSince(template: string, field: string, documents: readonly Written[]): { learned: number; unlearned: number } {
  const held = documents.filter((d) => d.template === template && holdsValue(d.values[field]))
  const unlearned = held.filter((d) => d.unlearned?.includes(field)).length
  return { learned: held.length - unlearned, unlearned }
}
