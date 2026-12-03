import { LitElement, css, html, nothing } from 'lit'
import { customElement, property, state } from 'lit/decorators.js'
import { describeError } from './errors.js'
import {
  bundledPacks,
  mainTemplate,
  packFromFolder,
  planPackImport,
  planRest,
  readPack,
  writePack,
  type PackPlan,
  type PackTemplate,
  type PackUnreadable,
  type PackWriteResult,
  type SamplePack,
  type VaultHolds,
} from './sample-packs.js'
import { strings } from './strings.js'
import { templateId } from './template-revision.js'
import { failureKind, vault, type VaultInfo } from './vault-client.js'
import { readVaultAgain, type ReadVault } from './vault-snapshot.js'

/** Records of a list listed by name before the rest are counted. */
const RECORDS_SHOWN = 3

/** `plan`: what the writing was started with — writing the rest is planned from it, so what was left out stays out. */
type Step =
  | { kind: 'choose' }
  | { kind: 'taken'; names: string[] }
  | { kind: 'writing'; written: number; total: number; plan: PackPlan }
  | { kind: 'ended'; result: Exclude<PackWriteResult, { kind: 'done' }>; total: number; plan: PackPlan }

/** A pack as the gallery lists it: its templates read, or why it cannot be brought in (`unread`: files of a folder not read). */
interface PackEntry {
  pack: SamplePack
  templates: PackTemplate[]
  unread?: number
  unreadable?: PackUnreadable
}

function entryOf(pack: SamplePack, unread?: number): PackEntry {
  const read = readPack(pack)
  return read.templates ? { pack, templates: read.templates, unread } : { pack, templates: [], unread, unreadable: read.unreadable }
}

/** Why a pack cannot be brought in, as the person reads it: the file to fix, and what is wrong with it. */
function describeUnreadable({ file, error }: PackUnreadable): string {
  if (file === 'pack.json') return strings.packJsonUnreadable(describeError(error))
  return file ? strings.packTemplateUnreadable(file, describeError(error)) : describeError(error)
}

/**
 * Sample packs the app carries, to bring into the vault as plain files: a pack's templates, and the records of the
 * lists its forms name. Before anything is written it shows the files that come in and how each judgment field starts
 * suggesting — from a prior the template carries, from the vault's own confirmed records, or off. Bringing a pack in
 * again writes only what is missing; a template whose name another template has comes in beside it, numbered, or is
 * left out. Once in, the files are the vault's own: nothing of the pack stays.
 */
@customElement('ll-packs')
export class LlPacks extends LitElement {
  static styles = css`
    :host {
      display: grid;
      grid-template-columns: minmax(220px, 300px) minmax(0, 1fr);
      min-height: 0;
      height: 100%;
      font-size: 13px;
      color: var(--dc-color-text);
    }
    .packs {
      border-right: 1px solid var(--dc-color-border);
      overflow: auto;
      padding: var(--dc-space-2);
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .group {
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.06em;
      color: var(--dc-color-text-muted);
      padding: var(--dc-space-3) var(--dc-space-2) var(--dc-space-1);
    }
    .pack {
      all: unset;
      box-sizing: border-box;
      display: grid;
      gap: 2px;
      padding: 9px 10px;
      border-radius: var(--dc-radius-md, 6px);
      cursor: pointer;
    }
    .pack:hover {
      background: var(--dc-color-surface);
    }
    .pack:focus-visible {
      outline: 2px solid var(--dc-color-accent);
      outline-offset: 1px;
    }
    .pack[aria-current='true'] {
      background: var(--dc-color-surface-raised, var(--dc-color-bg));
      box-shadow: inset 0 0 0 1px var(--dc-color-border);
    }
    .pack .t {
      font-weight: 600;
    }
    .pack .d {
      color: var(--dc-color-text-secondary);
      font-size: 12px;
    }
    .pack .m {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      color: var(--dc-color-text-muted);
      font-size: 11px;
      font-variant-numeric: tabular-nums;
    }
    .tag {
      padding: 0 6px;
      border-radius: 4px;
      background: var(--dc-color-surface-hover);
      color: var(--dc-color-text-secondary);
    }
    .detail {
      overflow: auto;
      padding: 20px 28px 32px;
      display: grid;
      gap: 22px;
      align-content: start;
      min-width: 0;
    }
    header {
      display: grid;
      gap: 4px;
      max-width: 68ch;
    }
    h2 {
      margin: 0;
      font-size: 22px;
      font-weight: 600;
    }
    p {
      margin: 0;
    }
    .lead {
      color: var(--dc-color-text-secondary);
    }
    h3 {
      margin: 0 0 8px;
      font-size: 12px;
      font-weight: 600;
      color: var(--dc-color-text-secondary);
    }
    .box {
      border: 1px solid var(--dc-color-border);
      border-radius: var(--dc-radius-md, 6px);
      background: var(--dc-color-surface-raised, var(--dc-color-bg));
      overflow-x: auto;
    }
    .file {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 8px;
      padding: 7px 12px;
      border-top: 1px solid var(--dc-color-border);
    }
    .file:first-child {
      border-top: 0;
    }
    .file .p {
      font-family: var(--dc-font-mono);
      font-size: 12px;
      overflow-wrap: anywhere;
    }
    .file .k,
    .more {
      color: var(--dc-color-text-muted);
      font-size: 11px;
    }
    .more {
      padding: 7px 12px;
      border-top: 1px solid var(--dc-color-border);
      font-size: 12px;
    }
    .file.taken .p {
      color: var(--dc-color-warning-text);
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
    }
    th,
    td {
      text-align: left;
      padding: 7px 12px;
      border-top: 1px solid var(--dc-color-border);
      vertical-align: top;
    }
    thead th {
      border-top: 0;
      background: var(--dc-color-surface);
      color: var(--dc-color-text-muted);
      font-weight: 500;
      font-size: 11px;
    }
    .promise {
      font-weight: 600;
      color: var(--dc-color-accent-text);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .none {
      color: var(--dc-color-text-muted);
    }
    .note {
      padding: 12px 14px;
      border-radius: var(--dc-radius-md, 6px);
      background: var(--dc-color-surface);
      max-width: 72ch;
      display: grid;
      gap: 4px;
    }
    .note p + p {
      color: var(--dc-color-text-secondary);
    }
    .actions {
      display: flex;
      gap: 8px;
      align-items: center;
      flex-wrap: wrap;
    }
    .where {
      color: var(--dc-color-text-muted);
      font-size: 12px;
    }
    .sk {
      height: 12px;
      border-radius: 4px;
      background: var(--dc-color-surface);
    }
    .loading {
      display: grid;
      gap: 10px;
      max-width: 520px;
    }
    dc-dialog {
      --dc-dialog-max-width: 520px;
    }
    .dialog {
      display: grid;
      gap: 14px;
    }
    .dialog h2 {
      font-size: 18px;
    }
    .opt {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: 8px;
      padding: 8px 10px;
      border-radius: var(--dc-radius-md, 6px);
      cursor: pointer;
    }
    .opt small {
      display: block;
      color: var(--dc-color-text-muted);
    }
    .bar {
      height: 4px;
      border-radius: 2px;
      background: var(--dc-color-surface-hover);
      overflow: hidden;
    }
    .bar i {
      display: block;
      height: 100%;
      background: var(--dc-color-accent);
    }
    .count {
      color: var(--dc-color-text-secondary);
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }
    .end {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      flex-wrap: wrap;
    }
    .failed {
      color: var(--dc-color-danger-text);
    }
    @media (max-width: 720px) {
      :host {
        grid-template-columns: minmax(0, 1fr);
        grid-template-rows: auto minmax(0, 1fr);
      }
      .packs {
        border-right: 0;
        border-bottom: 1px solid var(--dc-color-border);
        max-height: 40vh;
      }
      .detail {
        padding: 16px;
      }
    }
  `

  @property({ attribute: false }) vaultInfo?: VaultInfo

  /** The app's packs, then those opened from folders. One that does not read is listed with why, the others still chosen. */
  @state() private packs: PackEntry[] = bundledPacks().map((pack) => entryOf(pack))
  @state() private selected = (this.packs.find((p) => !p.unreadable) ?? this.packs[0])?.pack.id ?? ''
  /** A folder that held no pack, or whose pack could not be read — shown in place of a pack. */
  @state() private folderNote?: { name: string; failed?: string }
  /** The vault as read when the gallery opened, or why it could not be read. */
  @state() private holds?: ReadVault | { failed: string }
  @state() private step: Step = { kind: 'choose' }
  private stopAsked = false

  connectedCallback() {
    super.connectedCallback()
    void this.readHolds()
  }

  private async readHolds() {
    this.holds = undefined
    try {
      this.holds = await readVaultAgain()
    } catch (e) {
      this.holds = { failed: describeError(e) }
    }
  }

  private get current() {
    return this.packs.find((p) => p.pack.id === this.selected) ?? this.packs[0]
  }

  /** What the vault, as last read, holds that the pack's files could meet. */
  private vaultHolds(): VaultHolds | undefined {
    const holds = this.holds
    if (!holds || 'failed' in holds) return undefined
    return {
      templates: holds.templateItems.map((t) => ({ id: templateId(t.ref), name: holds.names.get(t.ref) ?? t.name })),
      documentIds: new Set(holds.documents.map((d) => d.id)),
    }
  }

  private plan(skip = false): PackPlan | undefined {
    const holds = this.vaultHolds()
    return holds && planPackImport(this.current.pack, holds, skip)
  }

  render() {
    return html`${this.renderList()}${this.renderDetail()}${this.renderDialog()}`
  }

  private renderList() {
    // The app's packs by their groups, then — from elsewhere — the packs opened from folders and the way to open one.
    const groups = [...new Set(this.packs.map((p) => p.pack.group).filter((g) => g !== strings.packsElsewhere)), strings.packsElsewhere]
    return html`<nav class="packs" aria-label=${strings.packsList} @keydown=${this.onListKey}>
      ${this.renderPacks(groups)}
      <button class="pack" type="button" id="open-pack-folder" @click=${() => void this.openFolder()}>
        <span class="t">${strings.packOpenFolder}</span>
        <span class="d">${strings.packOpenFolderMore}</span>
      </button>
    </nav>`
  }

  private renderPacks(groups: string[]) {
    return html`
      ${groups.map(
        (g) => html`${g ? html`<div class="group">${g}</div>` : nothing}
          ${this.packs
            .filter((p) => p.pack.group === g)
            .map(
              ({ pack, templates, unreadable }) => html`<button
                class="pack"
                type="button"
                data-pack=${pack.id}
                aria-current=${pack.id === this.selected ? 'true' : 'false'}
                @click=${() => this.choose(pack.id)}
              >
                <span class="t">${pack.title}</span>
                ${unreadable
                  ? html`<span class="d failed">${describeUnreadable(unreadable)}</span>`
                  : html`<span class="d">${pack.blurb}</span>
                <span class="m">
                  <span>${strings.packTemplates(templates.length)}</span>
                  ${pack.records.length ? html`<span>${strings.packRecords(pack.records.length)}</span>` : nothing}
                  ${templates.some((t) => t.judged.some((j) => j.start.kind === 'prior')) ? html`<span class="tag">${strings.packHasPrior}</span>` : nothing}
                  ${templates.some((t) => t.judged.some((j) => j.start.kind === 'off')) ? html`<span class="tag">${strings.packHasOff}</span>` : nothing}
                </span>`}
              </button>`,
            )}`,
      )}`
  }

  /** Opens the pack in a folder the person picks: it joins the list, chosen; a folder with no template says what a pack is. */
  private async openFolder() {
    if (this.step.kind !== 'choose') return
    let folder
    try {
      folder = await vault.pickPackFolder(strings.packOpenFolderTitle)
    } catch (e) {
      this.folderNote = { name: '', failed: describeError(e) }
      return
    }
    if (!folder) return
    const pack: SamplePack = { ...packFromFolder(folder), group: strings.packsElsewhere }
    if (!pack.unreadable && !pack.templates.length) {
      this.folderNote = { name: folder.name }
      return
    }
    const entry = entryOf(pack, folder.unread)
    if (entry.unreadable) {
      this.folderNote = { name: folder.name, failed: describeUnreadable(entry.unreadable) }
      return
    }
    this.packs = [...this.packs.filter((p) => p.pack.id !== pack.id), entry]
    this.folderNote = undefined
    this.selected = pack.id
  }

  private readonly onListKey = (e: KeyboardEvent) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const ids = this.packs.map((p) => p.pack.id)
    const i = ids.indexOf(this.selected)
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : Math.max(0, Math.min(ids.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))
    this.choose(ids[next])
    void this.updateComplete.then(() => this.renderRoot.querySelector<HTMLElement>(`[data-pack="${ids[next]}"]`)?.focus())
  }

  private choose(id: string) {
    if (this.step.kind !== 'choose') return
    this.folderNote = undefined
    this.selected = id
  }

  private renderFolderNote(note: { name: string; failed?: string }) {
    const back = () => (this.folderNote = undefined)
    return html`<section class="detail" aria-labelledby="folder-title">
      <header>
        <h2 id="folder-title">${note.failed ? strings.packFolderUnreadable : strings.packFolderEmpty(note.name)}</h2>
        ${note.failed ? html`<p class="lead" role="alert">${note.failed}</p>` : nothing}
      </header>
      <div class="note"><p>${strings.packWhatIsPack}</p><p>${strings.packWhatIsPackMore}</p></div>
      <div class="actions">
        <dc-button variant="primary" @click=${() => void this.openFolder()}>${strings.packOtherFolder}</dc-button>
        <dc-button variant="secondary" @click=${back}>${strings.packBackToList}</dc-button>
      </div>
    </section>`
  }

  private renderDetail() {
    if (this.folderNote) return this.renderFolderNote(this.folderNote)
    const { pack, templates, unread, unreadable } = this.current
    if (unreadable)
      return html`<section class="detail" aria-labelledby="pack-title">
        <header>
          <h2 id="pack-title">${pack.title}</h2>
          <p class="lead failed" role="alert">${describeUnreadable(unreadable)}</p>
        </header>
      </section>`
    const holds = this.holds
    if (!holds) return html`<section class="detail" aria-busy="true"><p class="lead" role="status">${strings.packsReading}</p><div class="loading" aria-hidden="true">${['45%', '80%', '100%', '100%', '70%'].map((w) => html`<div class="sk" style="width:${w}"></div>`)}</div></section>`
    if ('failed' in holds)
      return html`<section class="detail"><div class="note" role="alert"><p>${strings.packsReadFailed}</p><p>${holds.failed}</p></div>
        <div class="actions"><dc-button @click=${() => void this.readHolds()}>${strings.packsReadAgain}</dc-button></div></section>`
    const plan = this.plan()!
    const toWrite = plan.templates.length + plan.records.length
    const priors = templates.flatMap((t) => t.judged.flatMap((j) => (j.start.kind === 'prior' ? [j.start] : [])))
    return html`<section class="detail" aria-labelledby="pack-title">
      <header>
        <h2 id="pack-title">${pack.title}</h2>
        <p class="lead">${pack.blurb}</p>
      </header>
      <div>
        <h3>${strings.packFilesHeading}</h3>
        ${this.renderFiles(pack, templates, plan)}
      </div>
      <div>
        <h3>${strings.packStartHeading}</h3>
        ${this.renderStarts(templates)}
      </div>
      ${unread ? html`<div class="note" role="status"><p>${strings.packFolderUnread(unread)}</p></div>` : nothing}
      ${priors.length ? html`<div class="note"><p>${strings.packPriorNote}</p><p>${strings.packPriorNoteMore}</p></div>` : nothing}
      ${templates
        .filter((t) => t.records)
        .map((t) => html`<div class="note"><p>${strings.packRecordsNote(t.name, t.records)}</p></div>`)}
      ${plan.present.templates || plan.present.records
        ? html`<div class="note" role="status"><p>${toWrite ? strings.packPartlyIn(plan.present.templates, plan.present.records, toWrite) : strings.packAllIn}</p></div>`
        : nothing}
      <div class="actions">
        <dc-button id="bring-in" variant="primary" ?disabled=${toWrite === 0} @click=${() => this.bringIn()}>${strings.packBringIn}</dc-button>
        <span class="where">${strings.packWhere}</span>
      </div>
    </section>`
  }

  private renderFiles(pack: SamplePack, templates: PackTemplate[], plan: PackPlan) {
    const taken = new Set(plan.templates.filter((t) => t.taken).map((t) => t.file.name))
    const listed = templates.filter((t) => t.records)
    return html`<div class="box">
      ${templates.map(
        (t) => html`<div class="file ${taken.has(t.file.name) ? 'taken' : ''}">
          <span class="p">${strings.packTemplatePath(t.file.name)}${taken.has(t.file.name) ? strings.packNameTaken(t.name) : ''}</span>
          <span class="k">${t.referred ? strings.packReferredTemplate : strings.packFields(t.fields)}</span>
        </div>`,
      )}
      ${pack.records.slice(0, RECORDS_SHOWN).map(
        (r) => html`<div class="file"><span class="p">${strings.packRecordPath(r.name)}</span><span class="k">${strings.packRecord}</span></div>`,
      )}
      ${pack.records.length > RECORDS_SHOWN
        ? html`<div class="more">${strings.packMoreRecords(pack.records.length - RECORDS_SHOWN, listed.map((t) => t.name))}</div>`
        : nothing}
    </div>`
  }

  private renderStarts(templates: PackTemplate[]) {
    const rows = templates.flatMap((t) => t.judged.map((j) => ({ t, j })))
    if (!rows.length) return html`<p class="none">${strings.packNoJudged}</p>`
    return html`<div class="box"><table>
      <thead><tr><th>${strings.packColField}</th><th>${strings.packColTemplate}</th><th>${strings.packColStart}</th><th>${strings.packColPromise}</th></tr></thead>
      <tbody>
        ${rows.map(
          ({ t, j }) => html`<tr>
            <td><b>${j.label}</b></td>
            <td>${t.name}</td>
            <td>${strings.packStart(j.start)}</td>
            <td>${j.start.kind === 'prior' && (j.start.promise ?? j.start.coarse) !== null
              ? html`<span class="promise">${Math.round((j.start.promise ?? j.start.coarse!) * 100)}%</span>${j.start.promise === null ? html` <span class="none">${strings.packCoarsePromise}</span>` : nothing}`
              : html`<span class="none">${j.start.kind === 'off' ? '—' : strings.packNoPromise}</span>`}</td>
          </tr>`,
        )}
      </tbody>
    </table></div>`
  }

  private bringIn() {
    const plan = this.plan()
    if (!plan) return
    const taken = plan.templates.filter((t) => t.taken).map((t) => t.file.name.replace(/\.fd\.md$/, ''))
    if (taken.length) this.step = { kind: 'taken', names: taken }
    else void this.write(plan)
  }

  private async write(plan: PackPlan) {
    const info = this.vaultInfo
    if (!info) return
    const total = plan.templates.length + plan.records.length
    this.stopAsked = false
    this.step = { kind: 'writing', written: 0, total, plan }
    const result = await writePack(
      plan,
      { templatesDir: info.templatesDir, documentsDir: info.documentsDir, create: vault.create },
      (written) => (this.step = { kind: 'writing', written, total, plan }),
      () => this.stopAsked,
    )
    if (result.kind === 'done') {
      // The form the pack is for — found by its id, as a template written on an earlier try is not among this one's paths.
      const main = mainTemplate(this.current.templates)
      this.step = { kind: 'choose' }
      void this.readHolds() // what came in is now in: the pack reads as in, should it be chosen again
      const detail: PackImported = { pack: this.current.pack.title, id: main?.id, judged: main?.judged ?? [] }
      this.dispatchEvent(new CustomEvent('pack-imported', { detail, bubbles: true, composed: true }))
      return
    }
    this.step = { kind: 'ended', result, total, plan }
  }

  private renderDialog() {
    const step = this.step
    if (step.kind === 'choose') return nothing
    const close = () => {
      this.step = { kind: 'choose' }
      void this.readHolds()
    }
    if (step.kind === 'taken')
      return html`<dc-dialog aria-label=${strings.packTakenTitle} .open=${true} @close=${close}><div class="dialog">
        <h2>${strings.packTakenTitle}</h2>
        <p>${strings.packTakenBody(step.names)}</p>
        <div role="radiogroup" aria-label=${strings.packTakenTitle}>
          <label class="opt"><input type="radio" name="taken" id="taken-beside" checked /><span>${strings.packBeside}<small>${strings.packBesideMore}</small></span></label>
          <label class="opt"><input type="radio" name="taken" id="taken-skip" /><span>${strings.packSkip}<small>${strings.packSkipMore}</small></span></label>
        </div>
        <div class="end">
          <dc-button variant="secondary" @click=${close}>${strings.cancel}</dc-button>
          <dc-button id="taken-go" variant="primary" @click=${() => {
            const skip = this.renderRoot.querySelector<HTMLInputElement>('#taken-skip')?.checked ?? false
            const plan = this.plan(skip)
            if (plan) void this.write(plan)
          }}>${strings.packBringIn}</dc-button>
        </div>
      </div></dc-dialog>`
    // While files are written the only way out is «멈추기»: Escape or a click beside it would hide the writing, not stop it.
    // TODO(upstream: desktop-compact `dc-dialog` `closedby` — on main, unreleased after 0.16.0; the app takes it with that release)
    if (step.kind === 'writing')
      return html`<dc-dialog aria-label=${strings.packWritingTitle(this.current.pack.title)} closedby="none" .open=${true}><div class="dialog">
        <h2>${strings.packWritingTitle(this.current.pack.title)}</h2>
        <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax=${step.total} aria-valuenow=${step.written}><i style="width:${(step.written / Math.max(1, step.total)) * 100}%"></i></div>
        <p class="count" role="status">${strings.packWritingCount(step.written, step.total)}</p>
        <p class="none">${strings.packStopNote}</p>
        <div class="end"><dc-button id="stop" variant="secondary" @click=${() => (this.stopAsked = true)}>${strings.packStop}</dc-button></div>
      </div></dc-dialog>`
    const { result } = step
    const failed = result.kind === 'failed'
    return html`<dc-dialog aria-label=${failed ? strings.packFailedTitle(result.left) : strings.packStoppedTitle} .open=${true} @close=${close}><div class="dialog">
      <h2 class=${failed ? 'failed' : ''}>${failed ? strings.packFailedTitle(result.left) : strings.packStoppedTitle}</h2>
      ${failed ? html`<p>${failureKind(result.error) === 'io' ? strings.packWriteIo : describeError(result.error)}</p>` : nothing}
      <p>${strings.packEndedBody(result.written, result.left)}</p>
      <div class="end">
        <dc-button variant="secondary" @click=${close}>${strings.packKeepWritten}</dc-button>
        <dc-button id="write-rest" variant="primary" @click=${() => void this.writeRest(step.plan)}>${strings.packWriteRest}</dc-button>
      </div>
    </div></dc-dialog>`
  }

  /** Writes what is still missing under the choice first made: the vault read again, so what came in is not written twice. */
  private async writeRest(first: PackPlan) {
    await this.readHolds()
    const holds = this.vaultHolds()
    if (holds) await this.write(planRest(this.current.pack, holds, first))
  }
}

/** A pack came in: its title, its form's template id, and how that form's judgment fields start suggesting. */
export interface PackImported {
  pack: string
  id?: string
  judged: PackTemplate['judged']
}

declare global {
  interface HTMLElementTagNameMap {
    'll-packs': LlPacks
  }
}
