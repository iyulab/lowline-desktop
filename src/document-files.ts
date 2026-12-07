// New document and template files: never replacing one that is there.
import { updateFrontMatter } from '@formdown/core'
import { documentFileName, fileNameTitle } from './documents.js'
import { referenceTemplateBody, sampleTemplate, starterTemplate, strings } from './strings.js'
import { vault } from './vault-client.js'

/** Creates a document file in `dir`; a name already taken gets a number. Returns its vault path. */
export function createDocumentFile(
  dir: string,
  source: string,
  title: string | undefined,
  date = new Date(),
): Promise<string> {
  return vault.create(dir, documentFileName(date, title), source)
}

/**
 * Creates the file of a document others name — a customer — in `dir`: by its name alone, with no day before it, as that
 * name is what fields offer and tables show. A name already taken gets a number. Returns its vault path.
 */
export function createNamedFile(dir: string, source: string, name: string): Promise<string> {
  const title = fileNameTitle(name)
  return title ? vault.create(dir, `${title}.md`, source) : createDocumentFile(dir, source, undefined)
}

/** Creates the template of documents others name, called `name`, with the id `id`. Returns its vault path and source. */
export async function createReferenceTemplate(dir: string, name: string, id: string): Promise<{ path: string; source: string }> {
  const source = updateFrontMatter(referenceTemplateBody(name), { id, version: 1 })
  return { path: await vault.create(dir, `${fileNameTitle(name) || id}.fd.md`, source), source }
}

/**
 * Creates a template file in `dir` from the starter, under the new-template name — numbered when
 * taken — with an identity of its own. Returns its vault path.
 */
export function createTemplateFile(dir: string, now = Date.now()): Promise<string> {
  return vault.create(dir, `${strings.newTemplateName}.fd.md`, starterTemplate(`template-${now.toString(36)}`))
}

/** Puts the sample template in a new vault's `dir`. Returns its vault path. */
export function createSampleTemplate(dir: string, now = Date.now()): Promise<string> {
  return vault.create(dir, `${strings.sampleTemplateName}.fd.md`, sampleTemplate(`sample-${now.toString(36)}`))
}
