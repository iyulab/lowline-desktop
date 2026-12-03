import { LitElement, css, html, nothing } from 'lit'
import { customElement, property, state } from 'lit/decorators.js'
import { live } from 'lit/directives/live.js'
import { formdownTheme } from './formdown-theme.js'
import { words as formWords } from '@formdown/core/words/ko'
import { authoringCompletion, parseFormdown, setFieldAttribute } from '@formdown/core'
import {
  fileName,
  fileNameFor,
  moveSuggestToFields,
  nextVersion,
  optionsText,
  revisionChanges,
  revisionToSave,
  withVersion,
  type RevisionChange,
  referenceProblems,
  setOptions,
  setSuggest,
  sharedId,
  strayFields,
  templateInfo,
  templateProblems,
  type SourceFix,
} from './documents.js'
import { readVault, onVaultChanged } from './vault-snapshot.js'
import { templateId, templateVersion } from './template-revision.js'
import { judgedFields, judgedWithoutClues, type DocumentSnapshot } from './projection.js'
import type { TemplateItem } from './template-scope.js'
import './rename-control.js'
import './delete-control.js'
import './keep-copy-control.js'
import './chat-panel.js'
import type { ModelSettings } from './settings.js'
import { conflictNoticeFor, conflictOf, isCopy } from './conflicts.js'
import { describeError } from './errors.js'
import { confirmDiscard, markUnsaved } from './unsaved.js'
import { deleteFile, keepConflictCopy } from './file-lifecycle.js'
import { strings } from './strings.js'
import type { UnlistenFn } from '@tauri-apps/api/event'
import { failureKind, removedBy, Saves, touches, vault, type VaultChanged, type VaultEntry, type VaultInfo } from './vault-client.js'

/** What a template's file name ends with. */
const TEMPLATE_SUFFIX = '.fd.md'

/** A template: its Formdown source next to a live preview, saved in place. */
@customElement('ll-templates')
export class LlTemplates extends LitElement {
  static styles = [
    formdownTheme,
    css`
    :host {
      display: block;
      height: 100%;
      min-height: 0;
      container-type: inline-size;
    }
    .page {
      display: grid;
      grid-template-columns: 1fr 1fr;
      grid-template-rows: minmax(0, 1fr);
      gap: var(--dc-space-4);
      height: 100%;
    }
    .page.chatting {
      grid-template-columns: 1fr 1fr minmax(16rem, 22rem);
    }
    /* The page holds still (the app fills it) and each column scrolls on its own: the chat is as tall as the row,
       so its input stays in view however long the preview beside it grows. */
    ll-chat-panel {
      min-height: 0;
      box-sizing: border-box;
    }
    .side {
      overflow-y: auto;
    }
    /* Too narrow for three — the source and the preview at least 20rem each beside the chat: the chat takes the place
       of the fields and the preview while it is open. */
    @container (max-width: 60rem) {
      .page.chatting {
        grid-template-columns: 1fr minmax(16rem, 1fr);
      }
      .page.chatting > .side {
        display: none;
      }
    }
    section {
      display: flex;
      flex-direction: column;
      gap: var(--dc-space-2);
      min-height: 0;
    }
    /* The source is written here, so it is a plain text area (caret, selection, typing that undoes
       as one) drawn in the design system's colors, like its fields. */
    /* Short enough to fit the smallest window below the heading, the tabs and the bar. */
    textarea {
      flex: 1;
      min-height: 10rem;
      box-sizing: border-box;
      font-family: var(--dc-font-mono);
      font-size: 13px;
      padding: var(--dc-space-2);
      border: 1px solid var(--dc-color-border);
      border-radius: var(--dc-radius-sm);
      background: var(--dc-color-bg);
      color: var(--dc-color-text);
      resize: none;
    }
    textarea:focus-visible {
      outline: var(--dc-focus-ring-width) solid var(--dc-color-accent);
      outline-offset: 1px;
    }
    .preview {
      flex: 1 0 auto;
      border: 1px solid var(--dc-color-border);
      border-radius: var(--dc-radius-md);
      padding: var(--dc-space-3);
    }
    /* When the column is narrow the status goes to a line of its own; a heading or a button never breaks. */
    .bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--dc-space-2);
    }
    .bar > * {
      white-space: nowrap;
    }
    .bar > [role='status'],
    .bar > [role='alert'] {
      white-space: normal;
    }
    .message {
      color: var(--dc-color-text-muted);
    }
    .error {
      color: var(--dc-color-danger);
    }
    /* Said while typing, before a save: a warning, not a failure. */
    .revision-about,
    .revision-choice {
      margin: 0 0 var(--dc-space-2);
      padding: var(--dc-space-2) var(--dc-space-3);
      border: 1px solid var(--dc-color-border);
      border-radius: var(--dc-radius-md);
      background: var(--dc-color-surface);
      font-size: 0.875em;
    }
    .revision-about p,
    .revision-choice p {
      margin: 0 0 var(--dc-space-2);
    }
    .revision-choice label {
      display: grid;
      grid-template-columns: auto 1fr;
      column-gap: var(--dc-space-2);
      margin-top: var(--dc-space-1);
      cursor: pointer;
    }
    .revision-choice label span {
      grid-column: 2;
      color: var(--dc-color-text-muted);
    }
    .problems {
      margin: 0 0 var(--dc-space-2);
      padding-inline-start: 1.25em;
      color: var(--dc-color-warning-text);
      font-size: 0.875em;
    }
    /* Each field on one row: its judgment checkbox (as wide as its label, so a click beside it does
       nothing), then a choice field's options. */
    .fields {
      display: grid;
      grid-template-columns: max-content max-content minmax(8rem, 1fr);
      align-items: center;
      justify-items: start;
      gap: var(--dc-space-1) var(--dc-space-3);
    }
    .fields h3,
    .fields p {
      grid-column: 1 / -1;
    }
    .fields .label-edit {
      --ll-rename-width: 7rem;
      display: flex;
      align-items: center;
      gap: var(--dc-space-1);
    }
    .fields p {
      margin: 0;
      font-size: 0.875em;
    }
    .fields dc-input {
      justify-self: stretch;
    }
    h3 {
      margin: 0;
      font-size: 13px;
      font-weight: 600;
    }
  `,
  ]

  @property({ attribute: false }) vaultInfo!: VaultInfo
  /** The template's file. The app asks before leaving unsaved edits, so a new one is simply shown. */
  @property({ attribute: false }) path!: string
  /** The model the chat uses, if one is set up. */
  @property({ attribute: false }) model: ModelSettings | null = null

  /** The template files, conflict copies included: what tells whether this one has a copy. */
  @state() private entries: VaultEntry[] = []
  /** The vault's documents as last read: see `strayFields`. */
  @state() private documents: DocumentSnapshot[] = []
  /** The vault's templates as last read: see `sharedId`. */
  @state() private templateItems: TemplateItem[] = []
  @state() private selected?: string
  @state() private source = ''
  /** The open template as it was last read or saved: what the file holds unless changed outside. */
  private loaded = ''
  @state() private dirty = false
  private readonly saves = new Saves()
  /** The open template changed outside while it had unsaved edits: the person chooses which to keep. */
  @state() private changedOutside = false
  /** The trash would not take the open template: whether to delete it for good is being asked. */
  @state() private untrashable = false
  /** The trash would not take the original of the open conflict copy being kept: whether to delete it for good is being asked. */
  @state() private originalUntrashable = false
  @state() private message = ''
  @state() private error = ''
  /**
   * A field whose author turned suggestions off (`suggest:policy=off` — a field about a person) that the person ticked
   * to make a judgment field: it is turned on only once they say so, having been told what it undoes.
   */
  @state() private guardAsked?: string
  /** Whether the chat is open beside the template. */
  @state() private chatting = false
  /** Edits the documents written so far would read differently are saved as the next revision unless the person picks this one. */
  @state() private keepRevision = false
  /** The revision's note, opened from the revision beside the title. */
  @state() private aboutRevision = false
  /** A completion is being inserted: its own input is not completed again. */
  private completing = false

  private unlisten?: Promise<UnlistenFn>

  connectedCallback() {
    super.connectedCallback()
    void this.refresh()
    this.unlisten = onVaultChanged((change) => void this.outsideChange(change))
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    void this.unlisten?.then((stop) => stop())
    markUnsaved('templates', false)
  }

  willUpdate(changed: Map<string, unknown>) {
    if (changed.has('path') && this.path !== this.selected) void this.select(this.path).catch((e) => (this.error = describeError(e)))
  }

  updated(changed: Map<string, unknown>) {
    // A view no longer shown holds no edits: an outside change that lands after it left says nothing.
    if (changed.has('dirty')) markUnsaved('templates', this.isConnected && this.dirty)
  }

  /** Shows what another program did to the templates; an edit in progress is never replaced. */
  private async outsideChange(change: VaultChanged) {
    const mark = this.saves.mark()
    try {
      await this.refresh()
      const selected = this.selected
      // A save that ran meanwhile wrote what is on screen: what the notice says of the file before it no longer holds.
      if (!selected || !touches(change, selected) || !this.saves.quietSince(mark)) return
      if (removedBy(change, selected, this.entries.map((e) => e.path))) {
        // What is on screen is now held nowhere else: it is unsaved, whatever was typed.
        this.dirty = true
        this.error = strings.removedOutside
        this.message = '' // an earlier "saved" no longer holds
      } else {
        const source = await vault.read(selected)
        // A notice that changed nothing leaves the screen alone. An edit made while the file was being
        // read is not replaced: the notice was about the file, not about what was typed since.
        if (this.selected !== selected || source === this.loaded) return
        if (this.dirty) {
          this.error = strings.changedOutsideDirty
          this.message = ''
          this.changedOutside = true
        } else {
          this.show(selected, source)
          if (!change.rescan) this.message = strings.reloadedOutside
        }
      }
    } catch (e) {
      this.error = describeError(e)
    }
  }

  private async refresh() {
    try {
      this.entries = await vault.listTemplates()
      // The documents' values, for what they hold that the source no longer has.
      const read = await readVault()
      this.documents = read.documents
      this.templateItems = read.templateItems
    } catch (e) {
      this.error = describeError(e)
    }
  }

  private async select(path: string) {
    this.show(path, await vault.read(path))
  }

  private show(path: string, source: string) {
    this.error = ''
    this.message = ''
    this.source = source
    this.loaded = source
    this.selected = path
    this.dirty = false
    this.changedOutside = false
    this.keepRevision = false
    this.aboutRevision = false
  }

  /** Drops the unsaved edits and shows the template as it is on disk now. */
  private async readOutside() {
    if (!this.selected) return
    try {
      await this.select(this.selected)
      this.message = strings.reloadedOutside
    } catch (e) {
      this.error = describeError(e)
    }
  }

  /**
   * Takes what was typed into the source, completing a field just started (`___` → `___@`,
   * `@name: ` → `@name: []`). The completion goes in as typing does, so one undo takes it away.
   */
  private onSourceInput(e: InputEvent) {
    const area = e.target as HTMLTextAreaElement
    const caret = area.selectionStart
    if (e.inputType === 'insertText' && !this.completing && caret === area.selectionEnd) {
      const completion = authoringCompletion(area.value, caret)
      if (completion) {
        this.completing = true
        document.execCommand('insertText', false, completion.text)
        this.completing = false
        area.setSelectionRange(caret + completion.caret, caret + completion.caret)
      }
    }
    this.source = area.value
    this.dirty = true
    this.message = ''
  }

  /**
   * Puts a problem's fix in place of the source it is about, as typing does — one undo takes it away — with the caret
   * after it. Nothing is completed on top of it.
   */
  private applyFix(fix: SourceFix) {
    const area = this.renderRoot.querySelector('textarea')
    if (!area || area.value.length < fix.end) return
    area.focus()
    area.setSelectionRange(fix.start, fix.end)
    this.completing = true
    document.execCommand('insertText', false, fix.text)
    this.completing = false
  }

  /** A draft the chat wrote, or what the editor held before it: in the editor, unsaved — the person saves it. */
  private takeDraft(source: string) {
    if (source === this.source) return
    this.source = source
    this.dirty = true
    this.message = ''
  }

  /**
   * The source's fields: whether each is a judgment field, and a choice field's options (a select, or
   * a radio or checkbox group). Nothing while the source does not parse.
   */
  private fields(): { name: string; label: string; judgment: boolean; guarded: boolean; noClues: boolean; options?: string }[] {
    try {
      const on = new Set(judgedFields(this.source))
      const noClues = new Set(judgedWithoutClues(this.source))
      // A name used twice is one field to the documents: listed once (the problem is said above the source).
      const forms = parseFormdown(this.source).forms.filter((f, i, all) => all.findIndex((g) => g.name === f.name) === i)
      return forms.map((f) => ({
        name: f.name,
        label: f.label ?? f.name,
        judgment: on.has(f.name),
        guarded: f.suggest?.policy === 'off',
        noClues: noClues.has(f.name),
        options: ['select', 'radio', 'checkbox'].includes(f.type) && f.options?.length ? optionsText(f.options) : undefined,
      }))
    } catch {
      return []
    }
  }

  /** Moves the judgment fields a template written before named in its front matter onto the fields: an edit, kept by saving. */
  private moveToFields(moved: string) {
    this.source = moved
    this.dirty = true
    this.message = ''
    this.error = ''
  }

  /**
   * Turns suggestions on or off for a field: an edit of the source like any other, kept by saving. A field its author
   * turned them off for is asked about first (`guardAsked`), unless `confirmed`.
   */
  private toggleJudgment(field: string, on: boolean, guarded = false, confirmed = false) {
    this.guardAsked = undefined
    if (on && guarded && !confirmed) {
      this.guardAsked = field
      return
    }
    try {
      this.source = setSuggest(this.source, field, on)
      this.dirty = true
      this.message = ''
      this.error = ''
    } catch (e) {
      this.error = describeError(e)
    }
  }

  /**
   * Gives a field the name it shows — its label — leaving its name, which documents, the table and what was
   * learned know it by, as it is: an edit of the source like any other, kept by saving. A name left
   * empty, or the field's own name, takes the label away.
   */
  private setLabel(field: string, typed: string) {
    const label = typed.trim()
    const current = this.fields().find((f) => f.name === field)?.label
    if (label === current) return
    try {
      this.source = setFieldAttribute(this.source, field, 'label', label && label !== field ? label : undefined)
      this.dirty = true
      this.message = ''
      this.error = ''
    } catch (e) {
      this.error = describeError(e)
    }
  }

  /**
   * Writes a field's options, as typed, into its place in the source (`setOptions`): an edit of the source
   * like any other, kept by saving. A field is left with at least one option, and keeps its "other" choice.
   */
  private writeOptions(field: string, typed: string, input: HTMLInputElement & { value: string }) {
    try {
      const next = setOptions(this.source, field, typed)
      if (next === undefined) {
        input.value = this.fields().find((f) => f.name === field)?.options ?? '' // nothing to write: show what the source holds
        return
      }
      this.source = next
      this.dirty = true
      this.message = ''
      this.error = ''
    } catch (e) {
      this.error = describeError(e)
    }
  }

  /**
   * Gives the template the name typed — its file's name, which is what the sidebar shows (R-1).
   * Documents name their template by its id, not its file, so they stay with it. Unsaved edits are
   * saved first; a name another template has is refused.
   */
  private async rename(name: string) {
    const from = this.selected
    if (!from) return
    const file = fileNameFor(name, TEMPLATE_SUFFIX)
    if (!file) {
      this.error = strings.nameInvalid
      return
    }
    const to = `${from.slice(0, from.lastIndexOf('/') + 1)}${file}`
    if (to === from) return
    this.error = ''
    this.message = ''
    if (!(await this.savedFirst())) return
    try {
      await vault.rename(from, to)
      this.selected = to // the app lists it under its new name and hands it back: nothing to read again
      await this.refresh()
      this.message = strings.renamed
    } catch (e) {
      this.error = failureKind(e) === 'already-exists' ? strings.templateNameTaken : describeError(e)
    }
  }

  /**
   * Deletes the template — to the system's trash, or for good once the person chose that for a file
   * the trash would not take. Its documents stay: they name a template the vault no longer has. The
   * app is told with `ll-template-deleted`, and shows somewhere else.
   */
  private async delete(permanently: boolean) {
    const path = this.selected
    if (!path) return
    this.untrashable = false
    this.error = ''
    this.message = ''
    const deletion = await deleteFile(path, permanently)
    if (deletion !== 'deleted') {
      if (deletion === 'untrashable') this.untrashable = true
      else this.error = deletion.error
      return
    }
    this.dirty = false // what was on screen went with the file, as the question said
    const conflict = conflictOf(path, this.entries)
    if (conflict !== undefined && 'copyOf' in conflict) {
      // Deleting a conflict copy keeps its original, which is still the app's template: shown again.
      await this.refresh()
      try {
        await this.select(conflict.copyOf)
      } catch (e) {
        this.error = describeError(e)
        return
      }
      this.message = strings.keptOriginal(permanently)
      return
    }
    this.dispatchEvent(
      new CustomEvent('ll-template-deleted', { detail: { path, permanently }, bubbles: true, composed: true }),
    )
  }
  /**
   * Keeps the open conflict copy in its original's place: the original goes to the system's trash (or
   * for good, once the person chose that for a file the trash would not take), and the copy takes its
   * name — the one the app knows the template by. Unsaved edits to the copy are saved first.
   */
  private async keepCopy(permanently: boolean) {
    const copy = this.selected
    if (!copy) return
    const conflict = conflictOf(copy, this.entries)
    if (conflict === undefined || !('copyOf' in conflict)) return
    const original = conflict.copyOf
    this.originalUntrashable = false
    this.error = ''
    this.message = ''
    if (!(await this.savedFirst())) return
    const kept = await keepConflictCopy(copy, original, permanently)
    if (kept === 'untrashable') {
      this.originalUntrashable = true
      return
    }
    if (kept !== 'kept') {
      // Once the original is gone as asked, the copy stays under its own name, still a copy: the list shows it so.
      if (kept.originalGone) await this.refresh()
      this.error = kept.error
      return
    }
    await this.refresh()
    try {
      await this.select(original)
    } catch (e) {
      this.error = describeError(e)
      return
    }
    this.message = strings.keptCopy(permanently)
  }

  /** Saves unsaved edits to the open template first; false when they could not be saved — the error says why. */
  private async savedFirst(): Promise<boolean> {
    if (this.dirty) await this.save()
    return !this.dirty
  }

  /** Shows a conflict copy of the open template, once unsaved edits to it are let go. */
  private async viewCopy(copy: string) {
    if (!(await confirmDiscard())) return
    await this.select(copy).catch((e) => (this.error = describeError(e)))
  }


  /** Saves the template as it is on screen; the app's save shortcut calls this too. */
  save() {
    return this.saves.run(() => this.write())
  }

  private async write() {
    if (!this.selected) return
    this.error = ''
    this.message = '' // "saved" is said again only once this save has landed
    try {
      // Unreadable front matter would read as a missing id: say what is actually wrong.
      const unreadable = templateProblems(this.source).find((p) => p.kind === 'front-matter')
      if (unreadable) {
        this.error = strings.templateProblem(unreadable)
        return
      }
      templateInfo(this.source) // a template must name itself
      // An edit the documents written so far would read differently is a new revision, unless the person kept this one.
      // The source on screen takes it only once the save lands: a save that fails is not counted up again on the next.
      const next = revisionToSave(this.loaded, this.source, this.documents, this.keepRevision)
      const source = next ? withVersion(this.source, next) : this.source
      // Unless the person was told the file changed outside, an edit made there since is not overwritten unseen.
      try {
        if (this.changedOutside) await vault.write(this.selected, source)
        else await vault.writeIfUnchanged(this.selected, this.loaded, source)
      } catch (e) {
        if (failureKind(e) !== 'changed-outside') throw e
        this.error = strings.changedOutsideDirty
        this.changedOutside = true
        return
      }
      this.source = source
      this.loaded = source
      // The app's own writes are not reported back: a template made again after it was removed
      // outside rejoins the list here.
      await this.refresh()
      this.dirty = false
      this.changedOutside = false
      this.keepRevision = false
      this.message = next ? strings.savedAsRevision(next, this.revision().earlier) : strings.saved
      this.dispatchEvent(new CustomEvent('ll-confirmed', { bubbles: true, composed: true }))
    } catch (e) {
      this.error = describeError(e)
    }
  }

  /**
   * The open template's revision as saved, the next one when it is a whole number, how many of its documents were written
   * with an earlier one, and what the unsaved edits change in how the documents written so far read.
   */
  private revision(): { version: string; next?: string; earlier: number; changes: RevisionChange[] } {
    let id: string
    let version: string
    try {
      ;({ id, version } = templateInfo(this.loaded))
    } catch {
      return { version: '', earlier: 0, changes: [] }
    }
    const earlier = this.documents.filter((d) => templateId(d.template) === id && templateVersion(d.writtenWith ?? d.template) !== version).length
    // A source already naming another revision is saved as that one: nothing to ask.
    const asked = this.dirty && revisionToSave(this.loaded, this.source, this.documents, false) !== undefined
    const changes = asked ? revisionChanges(this.loaded, this.source, this.documents) : []
    return { version, next: nextVersion(version), earlier, changes }
  }

  /** The revision beside the title: what a revision is, and the way to save the template as the next one. */
  private renderRevisionChip() {
    const { version } = this.revision()
    if (!version) return nothing
    return html`<dc-button
      size="sm"
      variant="ghost"
      class="revision"
      aria-expanded=${this.aboutRevision ? 'true' : 'false'}
      @click=${() => (this.aboutRevision = !this.aboutRevision)}
      >${strings.revisionChip(version)}</dc-button
    >`
  }

  private renderRevision() {
    const { version, next, earlier, changes } = this.revision()
    const about = this.aboutRevision
      ? html`<div class="revision-about" role="note">
          <p>${strings.revisionAbout(version, earlier)}</p>
          ${next
            ? html`<dc-button size="sm" variant="secondary" @click=${() => void this.saveAsNext(next)}>${strings.revisionBump(next)}</dc-button>`
            : html`<p>${strings.revisionNotNumber(version)}</p>`}
        </div>`
      : nothing
    if (changes.length === 0 || !next) return about
    const written = Math.max(...changes.map((c) => c.documents))
    return html`${about}
      <div class="revision-choice" role="radiogroup" aria-label=${strings.revisionChoice}>
        <p>${strings.revisionTouches(written, changes.map((c) => strings.revisionChange(c)))}</p>
        <label
          ><input type="radio" name="revision" .checked=${live(!this.keepRevision)} @change=${() => (this.keepRevision = false)} /><b
            >${strings.revisionNext(next)}</b
          >
          <span>${strings.revisionNextHelp(version, next)}</span></label
        >
        <label
          ><input type="radio" name="revision" .checked=${live(this.keepRevision)} @change=${() => (this.keepRevision = true)} /><b
            >${strings.revisionSame(version)}</b
          >
          <span>${strings.revisionSameHelp}</span></label
        >
      </div>`
  }

  /** Saves the template, edits and all, as the revision after this one. */
  private async saveAsNext(next: string) {
    this.aboutRevision = false
    this.source = withVersion(this.source, next)
    this.dirty = true // the source names the next revision now: saved as that, not counted up again
    await this.save()
    if (!this.dirty) this.message = strings.savedAsRevision(next, this.revision().earlier)
  }

  /** What stands in the way of the source working as written, as it is typed. */
  private renderProblems() {
    let problems: ReturnType<typeof templateProblems>
    try {
      problems = [
        ...templateProblems(this.source),
        ...sharedId(this.source, this.path, this.templateItems),
        ...referenceProblems(this.source, this.templateItems),
        ...strayFields(this.source, this.documents),
      ]
    } catch {
      return nothing
    }
    if (problems.length === 0) return nothing
    return html`<ul class="problems" aria-label=${strings.templateProblemsTitle}>
      ${problems.map(
        (p) =>
          html`<li>
            ${strings.templateProblem(p)}
            ${p.kind === 'unrecognized-field' && p.fix
              ? html`<dc-button size="sm" @click=${() => this.applyFix(p.fix!)}>${strings.templateFix}</dc-button>`
              : nothing}
          </li>`,
      )}
    </ul>`
  }

  /** For a template that names its judgment fields in its front matter, as templates written before did: the way onto the fields. */
  private renderMoveToFields() {
    let moved: string | undefined
    try {
      moved = moveSuggestToFields(this.source)
    } catch {
      return nothing
    }
    if (moved === undefined) return nothing
    return html`<p class="message move-to-fields">
      ${strings.suggestInFrontMatter}
      <dc-button size="sm" @click=${() => this.moveToFields(moved)}>${strings.moveSuggestToFields}</dc-button>
    </p>`
  }

  /** The template's fields: each can be made a judgment field, and a choice field's options edited. */
  private renderFields() {
    const fields = this.fields()
    const commit = (field: string) => (e: Event) => {
      const input = e.currentTarget as HTMLInputElement
      this.writeOptions(field, input.value, input)
    }
    return html`<div class="fields" role="group" aria-label=${strings.fieldsTitle}>
      <h3>${strings.fieldsTitle}</h3>
      <p class="message">${strings.fieldsHelp}</p>
      ${this.renderMoveToFields()}
      ${fields.length === 0
        ? html`<p class="message">${strings.fieldsNone}</p>`
        : fields.map(
            (f) => html`<dc-checkbox
                name=${f.name}
                .checked=${live(f.judgment)}
                @change=${(e: Event) => this.toggleJudgment(f.name, (e.target as HTMLInputElement).checked, f.guarded)}
                >${f.label}</dc-checkbox
              >
              <span class="label-edit"
                ><ll-rename .name=${f.label} @ll-rename=${(e: CustomEvent<{ name: string }>) => this.setLabel(f.name, e.detail.name)}></ll-rename
              ></span>
              ${f.options
                ? html`<dc-input
                    aria-label=${strings.optionsOf(f.label)}
                    .value=${f.options}
                    @focusout=${commit(f.name)}
                    @keydown=${(e: KeyboardEvent) => {
                      if (e.key === 'Enter') commit(f.name)(e)
                    }}
                  ></dc-input>`
                : html`<span></span>`}
              ${f.guarded && !f.judgment
                ? html`<p class="message guarded" role=${this.guardAsked === f.name ? 'alert' : nothing}>
                    ${this.guardAsked === f.name ? strings.fieldGuardedAsk : strings.fieldGuarded}
                    ${this.guardAsked === f.name
                      ? html`<dc-button size="sm" @click=${() => this.toggleJudgment(f.name, true, true, true)}>${strings.fieldGuardedTurnOn}</dc-button>
                          <dc-button size="sm" variant="ghost" @click=${() => (this.guardAsked = undefined)}>${strings.fieldGuardedKeep}</dc-button>`
                      : nothing}
                  </p>`
                : nothing}
              ${f.noClues ? html`<p class="message no-clues">${strings.fieldNoClues}</p>` : nothing}`,
          )}
    </div>`
  }

  render() {
    return html`
      ${this.selected
        ? html`<div class="page ${this.chatting ? 'chatting' : ''}">
            <section>
              <div class="bar">
                <h3>${strings.templateSource}</h3>
                ${this.renderRevisionChip()}
                <dc-button size="sm" ?disabled=${!this.dirty} @click=${this.save}>${strings.save}</dc-button>
                <ll-rename
                  .name=${fileName(this.selected, TEMPLATE_SUFFIX)}
                  @ll-rename=${(e: CustomEvent<{ name: string }>) => void this.rename(e.detail.name)}
                  @ll-rename-cancel=${() => (this.error = '')}
                ></ll-rename>
                <ll-delete
                  heading=${isCopy(this.selected, this.entries) ? strings.deleteCopyHeading : strings.deleteTemplateHeading}
                  body=${(isCopy(this.selected, this.entries) ? strings.deleteCopyBody : strings.deleteTemplateBody)(this.dirty)}
                  .untrashable=${this.untrashable}
                  @ll-delete=${(e: CustomEvent<{ permanently: boolean }>) => void this.delete(e.detail.permanently)}
                  @ll-delete-cancel=${() => (this.untrashable = false)}
                ></ll-delete>
                ${this.error
                  ? html`<span class="error" role="alert">${this.error}</span>`
                  : html`<span class="message" role="status">${this.message}</span>`}
                ${this.changedOutside
                  ? html`<dc-button size="sm" variant="secondary" @click=${this.readOutside}>${strings.readOutside}</dc-button>`
                  : nothing}
                <dc-button
                  size="sm"
                  variant=${this.chatting ? 'secondary' : 'ghost'}
                  aria-pressed=${this.chatting ? 'true' : 'false'}
                  @click=${() => (this.chatting = !this.chatting)}
                  >${strings.chat}</dc-button
                >
              </div>
              ${conflictNoticeFor(this.selected, this.entries, TEMPLATE_SUFFIX, strings.conflictedTemplate, {
                view: (copy) => void this.viewCopy(copy),
                keep: (original) => html`<ll-keep-copy
                  original=${original}
                  .untrashable=${this.originalUntrashable}
                  @ll-keep-copy=${(e: CustomEvent<{ permanently: boolean }>) => void this.keepCopy(e.detail.permanently)}
                  @ll-keep-copy-cancel=${() => (this.originalUntrashable = false)}
                ></ll-keep-copy>`,
              })}
              ${this.renderRevision()}
              ${this.renderProblems()}
              <textarea
                spellcheck="false"
                aria-label=${strings.templateSource}
                .value=${this.source}
                @input=${this.onSourceInput}
              ></textarea>
            </section>
            <section class="side">
              ${this.renderFields()}
              <h3>${strings.preview}</h3>
              <div class="preview">
                <formdown-ui .content=${this.source} .words=${formWords}></formdown-ui>
              </div>
            </section>
            ${this.chatting
              ? html`<ll-chat-panel
                  aria-label=${strings.chat}
                  .model=${this.model}
                  .template=${this.source}
                  .saved=${this.loaded}
                  .templatesDir=${this.vaultInfo.templatesDir}
                  @ll-chat-draft=${(e: CustomEvent<{ source: string }>) => this.takeDraft(e.detail.source)}
                ></ll-chat-panel>`
              : nothing}
          </div>`
        : nothing}
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'll-templates': LlTemplates
  }
}
