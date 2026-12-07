// Sample packs: a folder of templates — and, for a template other templates' fields name (a code list, an item list),
// its records — that a person brings into the vault as plain files. Nothing of the pack stays behind once its files
// are in: they are the vault's own templates and documents, to change or delete. A template may carry, under
// `lowline.prior`, thresholds measured on sample records kept elsewhere; the sample records themselves never come in.

import { parseFormdown } from '@formdown/core'
import { documentFrontMatter, readPrior, saidOf, setDocumentId, suggestFields, templateInfo } from './documents.js'

export interface PackFile {
  /** The file's name in the pack — the name it comes in under. */
  name: string
  source: string
}

export interface SamplePack {
  id: string
  title: string
  group: string
  blurb: string
  /** Where it stands among the app's packs (`pack.json` `order`); packs without one come after, by title. */
  order?: number
  templates: PackFile[]
  records: PackFile[]
  /** Why it cannot be brought in, when its `pack.json` does not read: the pack is listed with the reason, nothing of it read. */
  unreadable?: PackUnreadable
}

/** How a judgment field of a pack's template starts suggesting. */
export type FieldStart =
  | { kind: 'prior'; source: string; records: number; promise: number | null; coarse: number | null }
  | { kind: 'own' }
  /** Turned on and off on the field (`suggest:policy=off`): a judgment about a person comes in off. */
  | { kind: 'off' }

export interface PackTemplate {
  file: PackFile
  id: string
  ref: string
  /** The name it shows under: its file name without `.fd.md`. */
  name: string
  fields: number
  /** Another template of the pack names it from a field: a code list, an item list. */
  referred: boolean
  /** Its records in the pack. */
  records: number
  judged: { field: string; label: string; start: FieldStart }[]
}

const TEMPLATE_SUFFIX = '.fd.md'

/** The packs the app carries, from `src/packs/<id>/` — `pack.json`, `templates/*.fd.md`, `records/*.md`. */
export function bundledPacks(): SamplePack[] {
  const raw = import.meta.glob('./packs/*/**/*', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
  const byPack = new Map<string, { path: string; source: string }[]>()
  for (const [path, source] of Object.entries(raw)) {
    const [, , id, ...rest] = path.split('/')
    byPack.set(id, [...(byPack.get(id) ?? []), { path: rest.join('/'), source }])
  }
  const order = (p: SamplePack) => p.order ?? Number.MAX_SAFE_INTEGER
  return [...byPack].map(([id, files]) => packFromFiles(id, files)).sort((a, b) => order(a) - order(b) || a.title.localeCompare(b.title, 'ko'))
}

/** Why a pack cannot be brought in: the file of it that does not read (`pack.json`, or a template by its name), and the error. */
export interface PackUnreadable {
  file?: string
  error: unknown
}

/**
 * A pack from its files, by their paths inside the pack folder. A `pack.json` that does not read as an object leaves the
 * pack titled by its id and `unreadable` — one broken pack does not take the others with it.
 */
export function packFromFiles(id: string, files: readonly { path: string; source: string }[]): SamplePack {
  const meta = files.find((f) => f.path === 'pack.json')
  let said: Partial<SamplePack> = {}
  let unreadable: PackUnreadable | undefined
  if (meta) {
    try {
      const parsed: unknown = JSON.parse(meta.source)
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
      said = parsed as Partial<SamplePack>
    } catch (error) {
      unreadable = { file: 'pack.json', error }
    }
  }
  if (unreadable) return { id, title: id, group: '', blurb: '', templates: [], records: [], unreadable }
  const named = (dir: string, suffix: string) =>
    files
      .filter((f) => f.path.startsWith(`${dir}/`) && f.path.endsWith(suffix))
      .map((f) => ({ name: f.path.slice(dir.length + 1), source: f.source }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }))
  return {
    id,
    title: said.title ?? id,
    group: said.group ?? '',
    blurb: said.blurb ?? '',
    order: typeof said.order === 'number' ? said.order : undefined,
    templates: named('templates', TEMPLATE_SUFFIX),
    records: named('records', '.md'),
  }
}

/** A pack folder as the shell reads it (`pick_pack_folder`): its files by their paths inside the folder. */
export interface PackFolder {
  name: string
  files: { path: string; source: string }[]
  /** Files it could hold that were not read: too large, not text, or past the most a pack is read with. */
  unread: number
}

/**
 * A pack read from a folder outside the vault: laid out as the app's own packs (`templates/`, `records/`), or —
 * without those folders — its templates (`*.fd.md`) and records (other `*.md`) side by side at the top. Its title is
 * `pack.json`'s, or the folder's name. A folder with no template is a pack with no templates.
 */
export function packFromFolder(folder: PackFolder): SamplePack {
  const nested = folder.files.some((f) => f.path.startsWith('templates/') || f.path.startsWith('records/'))
  const files = nested
    ? folder.files
    : folder.files.map((f) =>
        f.path === 'pack.json' || f.path.includes('/') ? f : { ...f, path: `${f.path.endsWith(TEMPLATE_SUFFIX) ? 'templates' : 'records'}/${f.path}` },
      )
  const id = `folder:${folder.name}`
  const pack = packFromFiles(id, files)
  // A record a person wrote may have no id; it gets one from its name and text, so bringing the pack in again finds
  // it in the vault instead of writing it twice.
  const records = pack.records.map((r) => (documentFrontMatter(r.source).id ? r : { ...r, source: setDocumentId(r.source, contentId(`${r.name}\n${r.source}`)) }))
  return { ...pack, title: pack.title === id ? folder.name : pack.title, records }
}

/** An id in the shape of a UUID that the same text always gets (cyrb128 — not for secrets, only to tell files apart). */
function contentId(text: string): string {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i)
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067)
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233)
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213)
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179)
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067)
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233)
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213)
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179)
  const hex = [h1 ^ h2 ^ h3 ^ h4, h2 ^ h1, h3 ^ h1, h4 ^ h1].map((h) => (h >>> 0).toString(16).padStart(8, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** The pack's templates as a person reads them before bringing them in: what each holds and how its judgments start. */
export function packTemplates(pack: SamplePack): PackTemplate[] {
  const read = pack.templates.map((file) => {
    const { id, ref } = templateInfo(file.source)
    return { file, id, ref, parsed: parseFormdown(file.source) }
  })
  const referredIds = new Set(read.flatMap((t) => t.parsed.forms.flatMap((f) => (f.relation?.type === 'fk' ? [f.relation.target] : []))))
  const recordsOf = new Map<string, number>()
  for (const record of pack.records) {
    const ref = documentFrontMatter(record.source).template
    if (ref) recordsOf.set(ref, (recordsOf.get(ref) ?? 0) + 1)
  }
  return read.map(({ file, id, ref, parsed }) => {
    const data = parsed.frontMatter?.data
    const said = saidOf(parsed.forms)
    const judged = suggestFields(data, parsed.forms, said)
    const { prior } = readPrior(data, judged)
    const label = (name: string) => parsed.forms.find((f) => f.name === name)?.label ?? name
    const start = (field: string): FieldStart => {
      const promises = prior?.[field]?.promises as { source?: unknown; records?: unknown; key?: unknown; coarse?: unknown } | undefined
      if (!promises) return { kind: 'own' }
      const num = (v: unknown) => (typeof v === 'number' ? v : null)
      return { kind: 'prior', source: String(promises.source ?? ''), records: num(promises.records) ?? 0, promise: num(promises.key), coarse: num(promises.coarse) }
    }
    const off = parsed.forms.filter((f) => f.suggest?.role === 'judged' && f.suggest.policy === 'off').map((f) => f.name)
    return {
      file,
      id,
      ref,
      name: file.name.slice(0, -TEMPLATE_SUFFIX.length),
      fields: new Set(parsed.forms.map((f) => f.name)).size,
      referred: referredIds.has(id),
      records: recordsOf.get(ref) ?? 0,
      judged: [
        ...judged.map((field) => ({ field, label: label(field), start: start(field) })),
        ...off.map((field) => ({ field, label: label(field), start: { kind: 'off' } as const })),
      ],
    }
  })
}

/**
 * The pack's templates as `packTemplates` reads them, or why the pack cannot be brought in — its `pack.json`, or the first
 * template that does not read, named so the person knows which file to fix.
 */
export function readPack(pack: SamplePack): { templates: PackTemplate[]; unreadable?: undefined } | { templates?: undefined; unreadable: PackUnreadable } {
  if (pack.unreadable) return { unreadable: pack.unreadable }
  try {
    return { templates: packTemplates(pack) }
  } catch (error) {
    const bad = pack.templates.find((t) => {
      try {
        templateInfo(t.source)
        parseFormdown(t.source)
        return false
      } catch {
        return true
      }
    })
    return { unreadable: { file: bad?.name, error } }
  }
}

/** What the vault holds that a pack's files could meet. */
export interface VaultHolds {
  templates: readonly { id: string; name: string }[]
  documentIds: ReadonlySet<string>
}

export interface PackPlan {
  /** Templates to write. `taken`: a template of another id has its name — it comes in under that name numbered. */
  templates: { file: PackFile; id: string; taken: boolean }[]
  records: PackFile[]
  /** Already in the vault — a template by its id, a record by its document id — and not written again. */
  present: { templates: number; records: number }
  /** The choice it was made under: templates whose name is taken are left out. Writing the rest is planned under it again. */
  skip: boolean
}

/**
 * What bringing the pack in writes: its templates whose id the vault does not have, and its records whose id no
 * document has — so bringing a pack in again writes only what is missing. `skip` leaves out templates whose name a
 * template of another id has (and their records); otherwise those come in under their name numbered.
 */
export function planPackImport(pack: SamplePack, holds: VaultHolds, skip = false): PackPlan {
  const ids = new Set(holds.templates.map((t) => t.id))
  const names = new Set(holds.templates.map((t) => t.name))
  const skipped = new Set<string>()
  const templates: PackPlan['templates'] = []
  let presentTemplates = 0
  for (const file of pack.templates) {
    const { id } = templateInfo(file.source)
    if (ids.has(id)) {
      presentTemplates++
      continue
    }
    const taken = names.has(file.name.slice(0, -TEMPLATE_SUFFIX.length))
    if (taken && skip) {
      skipped.add(id)
      continue
    }
    templates.push({ file, id, taken })
  }
  const records: PackFile[] = []
  let presentRecords = 0
  for (const file of pack.records) {
    const { template, id } = documentFrontMatter(file.source)
    if (template && skipped.has(template.split('@')[0])) continue
    if (id && holds.documentIds.has(id)) presentRecords++
    else records.push(file)
  }
  return { templates, records, present: { templates: presentTemplates, records: presentRecords }, skip }
}

/**
 * What is left to write after a stop or a failure: the pack planned again against the vault as it now is, under the
 * choice `plan` was made with — a template left out stays out instead of coming in numbered.
 */
export function planRest(pack: SamplePack, holds: VaultHolds, plan: PackPlan): PackPlan {
  return planPackImport(pack, holds, plan.skip)
}

/** Where a pack's files go, and how they are written — `create`, never replacing a file, numbering a name taken. */
export interface PackWriter {
  templatesDir: string
  documentsDir: string
  create: (dir: string, name: string, source: string) => Promise<string>
}

export type PackWriteResult =
  | { kind: 'done'; written: number; templatePaths: string[] }
  | { kind: 'stopped'; written: number; left: number; templatePaths: string[] }
  | { kind: 'failed'; written: number; left: number; error: unknown; templatePaths: string[] }

/**
 * Writes the plan's files — its templates first, then its records — one at a time, saying how far it got. It stops
 * before the next file once `stop` says so, and at the first file it cannot write; what was written stays.
 */
export async function writePack(
  plan: PackPlan,
  writer: PackWriter,
  progress: (written: number, total: number) => void,
  stop: () => boolean = () => false,
): Promise<PackWriteResult> {
  const files = [
    ...plan.templates.map((t) => ({ dir: writer.templatesDir, file: t.file, template: true })),
    ...plan.records.map((file) => ({ dir: writer.documentsDir, file, template: false })),
  ]
  const templatePaths: string[] = []
  let written = 0
  for (const { dir, file, template } of files) {
    if (stop()) return { kind: 'stopped', written, left: files.length - written, templatePaths }
    try {
      const path = await writer.create(dir, file.name, file.source)
      if (template) templatePaths.push(path)
    } catch (error) {
      return { kind: 'failed', written, left: files.length - written, error, templatePaths }
    }
    written++
    progress(written, files.length)
  }
  return { kind: 'done', written, templatePaths }
}

/** The templates of a pack's main form first: those no other template of it names, then the lists they name. */
export function mainTemplate(templates: readonly PackTemplate[]): PackTemplate | undefined {
  return templates.find((t) => !t.referred) ?? templates[0]
}
