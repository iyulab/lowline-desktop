import { LitElement, css, html, nothing } from 'lit'
import { customElement, property, state } from 'lit/decorators.js'
import { live } from 'lit/directives/live.js'
import { createNamedFile, createReferenceTemplate } from './document-files.js'
import { addKnownAs, namedValues, newDocument } from './documents.js'
import { describeError } from './errors.js'
import { newDocumentId } from './identity.js'
import {
  calledDocuments,
  canMerge,
  documentsSpelled,
  entriesOf,
  entryDocuments,
  isIdFor,
  linkEntry,
  mergeEntries,
  spelledAlike,
  spelledThere,
  splitEntry,
  templateIdFor,
  type Entry,
  type LinkableField,
  type RepeatedField,
  type ThereDocument,
} from './promotion.js'
import { strings } from './strings.js'
import { templateId } from './template-revision.js'
import { vault, type VaultInfo } from './vault-client.js'
import { readVault } from './vault-snapshot.js'

/** What a field was promoted to: the template, and how many of its documents were made — or, `there`, were there already. */
export interface Promoted {
  target: string
  /** The template's name, as the person gave it. */
  name: string
  made: number
  /** Set when the field was linked to a template there already: how many of its documents the values call. */
  there?: number
}

const countOf = (entries: readonly Entry[]) => entries.reduce((n, e) => n + entryDocuments(e), 0)

/**
 * The values of a text field that comes back, each to be a document: the person says which are the same and which are not
 * one of these, names the template, and has them made. The order is the template, its documents, and last — through
 * `finish`, the host's — the field itself, so a run stopped or failed leaves the field as it was; what was made stays, is
 * said, and is not made again by the next run, in this sheet or another. For a field whose values call documents of a
 * template there already (`LinkableField`) that template is the one: its documents are told what they are called, and only
 * values that call none get a new one. Sends `ll-promoted` (`Promoted`) once all is done
 * and `ll-promote-cancel` when closed before that.
 */
@customElement('ll-promote')
export class LlPromote extends LitElement {
  static styles = css`
    dc-dialog {
      --dc-dialog-sheet-width: 440px;
    }
    dc-dialog::part(dialog) {
      padding: 0;
    }
    dc-dialog::part(content) {
      display: flex;
      flex-direction: column;
      height: 100%;
    }
    .head,
    .foot {
      display: grid;
      gap: var(--dc-space-2);
      padding: var(--dc-space-4);
    }
    .foot {
      border-top: 1px solid var(--dc-color-border);
      background: var(--dc-color-surface);
    }
    h2 {
      margin: 0;
      font-size: 1.2em;
    }
    p {
      margin: 0;
    }
    .muted,
    label {
      color: var(--dc-color-text-muted);
    }
    label {
      display: grid;
      gap: var(--dc-space-1);
    }
    .tools {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--dc-space-2);
      min-height: var(--dc-control-height-sm, 26px);
    }
    ul {
      flex: 1;
      min-height: 6rem;
      margin: 0;
      padding: 0 var(--dc-space-4);
      overflow: auto;
      border-top: 1px solid var(--dc-color-border);
      list-style: none;
    }
    li {
      display: flex;
      align-items: center;
      gap: var(--dc-space-2);
      padding: var(--dc-space-1) 0;
      border-bottom: 1px solid var(--dc-color-border);
    }
    .value {
      flex: 1;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .also {
      display: block;
      font-size: 0.875em;
      color: var(--dc-color-text-muted);
    }
    .out .value {
      color: var(--dc-color-text-muted);
      text-decoration: line-through;
    }
    .count {
      color: var(--dc-color-text-muted);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    progress {
      width: 100%;
      accent-color: var(--dc-color-accent);
    }
    .actions {
      display: flex;
      justify-content: flex-end;
      gap: var(--dc-space-2);
    }
    .error {
      color: var(--dc-color-danger);
    }
  `

  @property({ attribute: false }) vaultInfo!: VaultInfo
  /** The field and its values; the sheet is open while there is one. */
  @property({ attribute: false }) field?: RepeatedField | LinkableField
  /** Makes the field name documents of the template `target`; what it throws is shown, and the run can be finished again. */
  @property({ attribute: false }) finish!: (field: string, target: string) => Promise<void>

  @state() private entries: Entry[] = []
  @state() private picked = new Set<Entry>()
  @state() private name = ''
  @state() private find = ''
  @state() private writing = false
  @state() private error = ''
  /** The template the documents are made of, once there is one: its name is settled then. */
  @state() private target?: { id: string; source: string }
  private stopping = false
  /** Linking: the document there already that a text is spelled as. */
  private documentSpelled: (text: string) => ThereDocument | undefined = () => undefined
  /** Linking: how many documents this sheet wrote, and how many the run under way is to have written. */
  @state() private written = 0
  @state() private toWrite = 0
  /** The ids of the documents this sheet made. */
  private created = new Set<string>()

  /** The template is one this sheet made, or wrote documents of: its name is settled. */
  @state() private settled = false
  private takingUp?: Promise<void>

  willUpdate(changed: Map<string, unknown>) {
    if (!changed.has('field')) return
    // Closed by the host while writing — the template changed outside: no more is made.
    this.stopping = true
    if (!this.field) return
    this.find = ''
    this.error = ''
    this.target = undefined
    this.settled = false
    this.entries = entriesOf(this.field.values)
    this.picked = new Set()
    this.documentSpelled = () => undefined
    this.written = 0
    this.created = new Set()
    if (this.base) {
      this.name = this.base.name
      this.entries = [] // none to act on until which have a document is read
      this.takingUp = this.readBase()
    } else this.rename(this.field.label)
  }

  /** The template there already that the field is being linked to. */
  private get base() {
    return this.field && 'base' in this.field ? this.field.base : undefined
  }

  /** Lists the values with the documents of the base they call. */
  private async readBase() {
    const { field, base } = this
    if (!field || !base) return
    try {
      const read = await readVault()
      const item = read.templateItems.find((t) => templateId(t.ref) === base.id)
      const source = item && (await vault.read(item.path))
      if (this.field !== field) return
      if (source === undefined) throw new Error(strings.missingReference(base.name, base.id))
      this.target = { id: base.id, source }
      this.documentSpelled = documentsSpelled(read.documents, base.id)
      this.change(entriesOf(field.values, base.id, calledDocuments(read.documents)))
    } catch (e) {
      if (this.field === field) this.error = describeError(e)
    }
  }

  private rename(name: string) {
    this.name = name
    this.takingUp = this.takeUp()
  }

  /**
   * A run stopped before — here, or by the app closing — left a template by this name with documents known as some of the
   * values: the sheet goes on with it, while it has that name.
   */
  private async takeUp() {
    const { field, name } = this
    if (!field) return
    const called = this.shownName
    let found: { id: string; source: string } | undefined
    let entries = entriesOf(field.values)
    try {
      const read = await readVault()
      const documentsCalled = calledDocuments(read.documents)
      // The name may have been taken when the run began: its template is then a numbered one.
      for (const item of read.templateItems) {
        const id = templateId(item.ref)
        if (!isIdFor(id, called)) continue
        const there = entriesOf(field.values, id, documentsCalled)
        if (!there.some((e) => e.made)) continue
        found = { id, source: await vault.read(item.path) }
        entries = there
        break
      }
    } catch {
      // The run starts anew; a vault that cannot be read says so when it is written.
    }
    if (this.field !== field || this.name !== name || this.settled) return
    // What the person put together or left out stays, unless which values have a document changed.
    if (!found && !this.target) return
    this.target = found
    this.change(entries)
  }

  private get included() {
    return this.entries.filter((e) => !e.out)
  }

  private get made() {
    return this.entries.filter((e) => e.made).length
  }

  private get shownName() {
    return this.name.trim() || this.field?.label || ''
  }

  private async run() {
    const field = this.field
    if (this.writing || !field) return
    this.writing = true
    this.stopping = false
    this.error = ''
    this.picked = new Set()
    try {
      await this.takingUp
      const name = this.shownName
      this.settled = true
      if (!this.target) {
        const taken = new Set((await readVault()).templates.map((t) => templateId(t.ref)))
        const id = templateIdFor(name, taken)
        this.target = { id, source: (await createReferenceTemplate(this.vaultInfo.templatesDir, name, id)).source }
      }
      const { id, source } = this.target
      const left = this.included.filter((e) => !e.made)
      this.toWrite = this.written + left.length
      const paths = new Map<string, string>()
      if (left.some((e) => e.document !== undefined))
        for (const d of (await readVault()).documents) if (templateId(d.template) === id) paths.set(d.id, d.path)
      for (const entry of left) {
        if (this.stopping) return
        const texts = entry.texts.map((t) => t.text)
        const path = entry.document === undefined ? undefined : paths.get(entry.document)
        if (path !== undefined) {
          const before = await vault.read(path)
          const after = addKnownAs(before, texts)
          if (after !== before) await vault.writeIfUnchanged(path, before, after)
        } else {
          // None yet, or removed since the list was read.
          const made = newDocumentId()
          await createNamedFile(this.vaultInfo.documentsDir, newDocument(source, namedValues(source, texts[0]), made, {}, texts), texts[0])
          entry.document = made
          this.created.add(made)
        }
        entry.made = true
        this.written++
      }
      if (this.stopping) return
      await this.finish(field.field, id)
      const made = this.included.filter((e) => this.created.has(e.document!)).length
      const detail: Promoted = this.base ? { target: id, name, made, there: this.included.length - made } : { target: id, name, made: this.made }
      this.dispatchEvent(new CustomEvent<Promoted>('ll-promoted', { detail, bubbles: true, composed: true }))
    } catch (e) {
      this.error = describeError(e)
      if (!this.target) this.settled = false
    } finally {
      this.writing = false
    }
  }

  private close() {
    if (this.writing) return
    this.dispatchEvent(new CustomEvent('ll-promote-cancel', { bubbles: true, composed: true }))
  }

  private pick(entry: Entry, on: boolean) {
    const picked = new Set(this.picked)
    if (on) picked.add(entry)
    else picked.delete(entry)
    this.picked = picked
  }

  private change(entries: Entry[]) {
    this.entries = entries
    this.picked = new Set()
  }

  private renderEntry(entry: Entry, alike: readonly Entry[] = [], there?: ThereDocument) {
    const [first, ...also] = entry.texts.map((t) => t.text)
    return html`<li class=${entry.out ? 'out' : ''}>
      <dc-checkbox
        aria-label=${strings.promotePick(first)}
        .checked=${live(this.picked.has(entry))}
        ?disabled=${this.writing || !!entry.out}
        @change=${(e: Event) => this.pick(entry, (e.target as HTMLInputElement).checked)}
      ></dc-checkbox>
      <span class="value">${first}${also.length ? html`<span class="also">${strings.promoteAlso(also)}</span>` : nothing}${alike.length && !this.writing
          ? html`<span class="also"
              >${strings.promoteAlike(alike.flatMap((e) => e.texts.map((t) => t.text)))}
              <dc-button
                size="sm"
                variant="ghost"
                aria-label=${`${first} ${strings.promoteAlikeMerge}`}
                @click=${() => this.change(mergeEntries(this.entries, new Set([entry, ...alike])))}
                >${strings.promoteAlikeMerge}</dc-button
              ></span
            >`
          : nothing}${entry.named !== undefined ? html`<span class="also">${strings.linkedTo(entry.named)}</span>` : nothing}${there && !this.writing
          ? html`<span class="also"
              >${strings.linkAlike(there.name)}
              <dc-button
                size="sm"
                variant="ghost"
                aria-label=${`${first} ${strings.linkAlikeTo}`}
                @click=${() => this.change(linkEntry(this.entries, entry, there))}
                >${strings.linkAlikeTo}</dc-button
              ></span
            >`
          : nothing}</span>
      <span class="count">${strings.promoteDocuments(entryDocuments(entry))}</span>
      ${entry.made
        ? html`<span class="count">${this.base && !this.created.has(entry.document!) ? strings.linkKnown : strings.promoteMade}</span>`
        : html`${entry.document !== undefined ? html`<span class="count">${strings.linkThere}</span>` : nothing}
            ${entry.parts
              ? html`<dc-button
                  size="sm"
                  variant="ghost"
                  aria-label=${`${first} ${strings.promoteSplit}`}
                  ?disabled=${this.writing}
                  @click=${() => this.change(splitEntry(this.entries, entry))}
                  >${strings.promoteSplit}</dc-button
                >`
              : nothing}
            <dc-button
              size="sm"
              variant="ghost"
              aria-label=${`${first} ${entry.out ? strings.promoteIn : strings.promoteOut}`}
              ?disabled=${this.writing}
              @click=${() => this.change(this.entries.map((e) => (e === entry ? { ...e, out: !e.out } : e)))}
              >${entry.out ? strings.promoteIn : strings.promoteOut}</dc-button
            >`}
    </li>`
  }

  private linkNote(name: string, make: number, out: Entry[]) {
    if (this.writing) return strings.linkWriting(this.written, this.toWrite)
    if (this.error) return strings.linkFailed(this.error, this.written)
    if (this.written) return strings.linkStopped(this.written)
    if (!this.target) return ''
    if (make === 0) return strings.linkNothing
    const write = this.included.filter((e) => e.document !== undefined && !e.made).length
    return strings.linkNote(write, countOf(this.entries), countOf(out), name)
  }

  private note(make: number, out: Entry[]) {
    if (this.base) return this.linkNote(this.base.name, make, out)
    if (this.writing) return strings.promoteWriting(this.made, make)
    if (this.error) return strings.promoteFailed(this.error, this.made)
    if (this.target) return strings.promoteStopped(this.shownName, this.made)
    if (make === 0) return strings.promoteNothing
    return strings.promoteNote(countOf(this.entries), countOf(out), this.shownName)
  }

  private heading(field: RepeatedField) {
    return this.base ? strings.linkTitle(field.label, this.base.name) : strings.promoteTitle(field.label)
  }

  private renderSheet(field: RepeatedField) {
    const { base } = this
    const make = this.included.length
    const there = this.included.filter((e) => e.document !== undefined && !this.created.has(e.document)).length
    const out = this.entries.filter((e) => e.out)
    const alike = spelledAlike(this.entries)
    const spelled = spelledThere(this.entries, this.documentSpelled)
    const find = this.find.trim()
    const shown = find ? this.entries.filter((e) => e.texts.some((t) => t.text.includes(find))) : this.entries
    return html`<div class="head">
      <h2>${this.heading(field)}</h2>
      <p class="muted">${base ? strings.linkHelp(base.name) : strings.promoteHelp}</p>
      ${base
        ? nothing
        : html`<label
            >${strings.promoteName}<dc-input
              class="name"
              aria-label=${strings.promoteName}
              .value=${this.name}
              ?disabled=${this.writing || this.settled}
              @input=${(e: Event) => this.rename((e.target as HTMLInputElement).value)}
            ></dc-input
          ></label>`}
      <dc-input
        class="find"
        type="search"
        aria-label=${strings.promoteFind}
        placeholder=${strings.promoteFind}
        .value=${this.find}
        @input=${(e: Event) => (this.find = (e.target as HTMLInputElement).value)}
      ></dc-input>
      <div class="tools">
        <span class="count">${base && !this.target ? nothing : base ? strings.linkCount(there, make - there, out.length) : strings.promoteCount(make, out.length)}</span>
        ${this.picked.size > 1 && !this.writing
          ? !canMerge(this.picked)
            ? html`<span class="count" role="status">${strings.mergeNotTwo}</span>`
            : html`<dc-button size="sm" variant="secondary" @click=${() => this.change(mergeEntries(this.entries, this.picked))}
              >${strings.promoteMerge(this.picked.size)}</dc-button
            >`
          : nothing}
      </div>
    </div>
    <ul aria-label=${strings.promoteValues}>
      ${shown.length > 0 || (base && !this.target) ? shown.map((e) => this.renderEntry(e, alike.get(e), spelled.get(e))) : html`<li class="muted">${strings.promoteNoMatch}</li>`}
    </ul>
    <div class="foot">
      <p class=${this.error && !this.writing ? 'error' : 'muted'} role=${this.error && !this.writing ? 'alert' : 'status'}>${this.note(make, out)}</p>
      ${this.writing ? html`<progress max=${(base ? this.toWrite : make) || 1} .value=${base ? this.written : this.made}></progress>` : nothing}
      <div class="actions">
        ${this.writing
          ? html`<dc-button variant="secondary" @click=${() => (this.stopping = true)}>${strings.promoteStop}</dc-button>`
          : html`<dc-button variant="secondary" @click=${() => this.close()}>${(base ? this.written : this.target) ? strings.promoteClose : strings.cancel}</dc-button>
              <dc-button variant="primary" ?disabled=${make === 0} @click=${() => void this.run()}
                >${base ? strings.linkGo(base.name) : this.target ? strings.promoteRest(make - this.made) : strings.promoteGo(make)}</dc-button
              >`}
      </div>
    </div>`
  }

  render() {
    const field = this.field
    return html`<dc-dialog
      placement="end"
      closedby=${this.writing ? 'none' : 'closerequest'}
      aria-label=${field ? this.heading(field) : ''}
      .open=${!!field}
      @close=${(e: Event) => {
        e.stopPropagation()
        this.close()
      }}
    >
      ${field ? this.renderSheet(field) : nothing}
    </dc-dialog>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'll-promote': LlPromote
  }
}
