import { LitElement, css, html, nothing, svg } from 'lit'
import { customElement, property, state } from 'lit/decorators.js'
import type { UnlistenFn } from '@tauri-apps/api/event'
import { describeError } from './errors.js'
import type { FieldCurve, TemplateSnapshot } from './projection.js'
import { strings } from './strings.js'
import { parsePresentations } from './events.js'
import { currentRefs, revisedRef, templateId, templateVersion } from './template-revision.js'
import { holding, learnFromNext, learnedSince } from './learn-from.js'
import { host, vault, type VaultChanged, type VaultInfo } from './vault-client.js'
import { SidecarUnavailable, syncVault, onVaultChanged } from './vault-snapshot.js'
import type { WeeklyCountsReport } from './weekly-counts.js'

/** The decisions each rate is taken over — the sidecar's window. */
const WINDOW = 10
/** How often the view asks again while a replay is still choosing. */
const FOLLOW_MS = 1000

/** Plot area, in viewBox units. */
const W = 600
const H = 120
const PAD = { top: 8, right: 44, bottom: 8, left: 36 }

/**
 * Whether suggestions get better with use: for each judgment field, the share of recent
 * suggestions people took as offered, decision by decision — the vault's event files, read again.
 */
@customElement('ll-learning')
export class LlLearning extends LitElement {
  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--dc-space-5);
      font-size: 13px;
    }
    section {
      display: flex;
      flex-direction: column;
      gap: var(--dc-space-2);
    }
    h2 {
      margin: 0;
      font-size: 14px;
      font-weight: 600;
    }
    .figures {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: var(--dc-space-2) var(--dc-space-4);
    }
    .headline {
      font-size: 20px;
      font-variant-numeric: tabular-nums;
    }
    .secondary {
      color: var(--dc-color-text-secondary);
      font-variant-numeric: tabular-nums;
    }
    .unkept {
      display: grid;
      gap: var(--dc-space-1);
      justify-items: start;
      border-left: 3px solid var(--dc-color-warning);
      padding-left: var(--dc-space-3);
    }
    .unkept p,
    .since p,
    .relearn p {
      margin: 0;
      max-width: 72ch;
    }
    .since {
      display: grid;
      gap: var(--dc-space-1);
      justify-items: start;
      border-left: 3px solid var(--dc-color-accent);
      padding-left: var(--dc-space-3);
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--dc-space-2);
    }
    .relearn {
      display: grid;
      gap: var(--dc-space-2);
      max-width: 640px;
      padding: var(--dc-space-3);
      border: 1px solid var(--dc-color-border);
      border-radius: var(--dc-radius-md);
      background: var(--dc-color-surface-raised);
    }
    .relearn pre {
      margin: 0;
      padding: var(--dc-space-2);
      border-radius: var(--dc-radius-sm);
      background: var(--dc-color-surface);
      font: var(--dc-font-size-sm) / 1.5 var(--dc-font-mono);
      white-space: pre-wrap;
    }
    .relearn .error {
      color: var(--dc-color-danger);
    }
    p.replay {
      margin: 0;
    }
    /* A line of prose stays readable however wide the window: the replay and what it is counted on run long. */
    p.secondary {
      max-width: 72ch;
    }
    svg {
      width: 100%;
      height: auto;
      max-width: 720px;
      overflow: visible;
    }
    .grid {
      stroke: var(--dc-color-border);
      stroke-width: 1;
      vector-effect: non-scaling-stroke;
    }
    .axis {
      fill: var(--dc-color-text-muted);
      font-size: 11px;
    }
    .line {
      fill: none;
      stroke: var(--ll-chart-line, #3c67a3);
      stroke-width: 2;
      stroke-linejoin: round;
      stroke-linecap: round;
      vector-effect: non-scaling-stroke;
    }
    .end {
      fill: var(--ll-chart-line, #3c67a3);
      stroke: var(--dc-color-bg);
      stroke-width: 2;
    }
    .value {
      fill: var(--dc-color-text);
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }
    .hit {
      fill: transparent;
    }
    .hit:hover {
      fill: var(--ll-chart-line, #3c67a3);
      fill-opacity: 0.15;
    }
    details table {
      border-collapse: collapse;
      font-variant-numeric: tabular-nums;
    }
    details th,
    details td {
      text-align: right;
      padding: 2px var(--dc-space-3) 2px 0;
    }
    details.counts pre {
      max-height: 240px;
      overflow: auto;
      font-size: 12px;
      background: var(--dc-color-surface);
      border: 1px solid var(--dc-color-border);
      padding: var(--dc-space-2);
    }
    ul.legend {
      margin: 0;
      padding-left: 1.2em;
    }
    .message {
      color: var(--dc-color-text-muted);
      max-width: 60ch;
    }
    .error {
      color: var(--dc-color-danger);
    }
  `

  @property({ attribute: false }) vaultInfo!: VaultInfo

  @state() private curves: FieldCurve[] = []
  @state() private templates: TemplateSnapshot[] = []
  @state() private names = new Map<string, string>()
  @state() private waiting = true
  @state() private counts?: WeeklyCountsReport
  @state() private copied: 'no' | 'yes' | 'failed' = 'no'
  @state() private error = ''
  /** The templates' files, by reference: learning a field anew writes its template's. */
  @state() private paths = new Map<string, string>()
  @state() private documents: { template: string; values: Record<string, unknown>; unlearned?: string[] }[] = []
  /** The field being learned anew from its template's next revision — asked, being written, or failed to write. */
  @state() private relearn?: { template: string; field: string; phase: 'ask' | 'saving' | 'failed'; reason?: string }

  private unlisten?: Promise<UnlistenFn>
  private following?: ReturnType<typeof setTimeout>

  connectedCallback() {
    super.connectedCallback()
    void this.load()
    this.unlisten = onVaultChanged((change) => void this.load(change))
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    void this.unlisten?.then((stop) => stop())
    clearTimeout(this.following)
  }

  private async load(change?: VaultChanged) {
    try {
      const synced = await syncVault(change)
      // What this device showed is an aid to the counts: without it they are decisions alone.
      // Shown under an earlier revision, a suggestion counts for its template as it is now, as its events do.
      const current = currentRefs(synced.templates)
      const shown = parsePresentations(await vault.readPresentations().catch(() => '')).map((p) => ({ ...p, template: revisedRef(p.template, current) }))
      // The counts number the forms of these templates: both change together, or a render between would read one
      // against the other's numbering.
      const counts = await host.weeklyCounts(shown)
      this.templates = synced.templates
      this.names = synced.names
      this.paths = new Map(synced.templateItems.map((t) => [t.ref, t.path]))
      this.documents = synced.documents
      this.counts = counts
      this.copied = 'no'
      this.curves = await host.curves()
      this.error = ''
      this.follow()
    } catch (e) {
      this.error = e instanceof SidecarUnavailable ? strings.hostFailed(e.message) : describeError(e)
    } finally {
      this.waiting = false
    }
  }

  /**
   * While a field's replay is still choosing its strength — for the first time, or again as its history grew — asks again
   * until it has: what it chose shows up here when it is done, without the view having to be opened again.
   */
  private follow() {
    clearTimeout(this.following)
    if (!this.isConnected || !this.curves.some((c) => c.whyNoReplay === 'pending' || c.rechoosing)) return
    this.following = setTimeout(async () => {
      try {
        this.curves = await host.curves()
      } catch (e) {
        this.error = describeError(e)
        return
      }
      this.follow()
    }, FOLLOW_MS)
  }

  /** The fields the field's suggestions rest on, when its replay chose a few of them rather than every value filled in. */
  private renderDependsOn(curve: FieldCurve) {
    const fields = curve.replay?.dependsOn
    if (!fields?.length) return nothing
    return html`<p class="secondary depends-on">${strings.learningDependsOn(fields.map((f) => this.fieldLabel(curve.template, f)))}</p>`
  }

  /** How typing did on replay, for a field whose value is typed out — suggested or not before typing. */
  private renderTyping(curve: FieldCurve) {
    if (!curve.typing) return nothing
    return html`<p class="secondary typing">${strings.learningTyping(curve.typing)}</p>`
  }

  /**
   * Why values settled alongside are not offered — and, when no strength was right often enough for them but similar records
   * are offered, that the field is suggested from those alone.
   */
  private noReplay(curve: FieldCurve) {
    return curve.whyNoReplay === 'below-target' && curve.similar?.offered ? strings.learningSimilarOnly : strings.learningNoReplay(curve.whyNoReplay, curve.closest)
  }

  /** How similar records did on replay where values settled alongside suggested nothing, and whether they are offered. */
  private renderSimilar(curve: FieldCurve) {
    if (!curve.similar) return nothing
    return html`<p class="secondary similar">${strings.learningSimilar(curve.similar, !curve.unkept)}</p>`
  }

  /** How the field's class did on replay where its value was not suggested, when its template names a class. */
  private renderClass(curve: FieldCurve) {
    if (!curve.coarse) return nothing
    return html`<p class="secondary class">${strings.learningClass(curve.coarse, !curve.unkept)}</p>`
  }

  private label(curve: FieldCurve): string {
    const template = this.templates.find((t) => t.ref === curve.template)
    return template?.fields.find((f) => f.name === curve.field)?.label ?? curve.field
  }

  render() {
    if (this.error) return html`<p class="error" role="alert">${this.error}</p>`
    if (this.waiting) return html`<p class="message" role="status">${strings.hostStarting}</p>`
    if (this.curves.length === 0) return html`<p class="message">${strings.learningEmpty}</p>`
    return html`${this.renderOutside()}${this.curves.map((c) => this.renderCurve(c))}${this.renderCounts()}`
  }

  /**
   * For each form, how many of the documents suggestions learn from were written by another program and never
   * saved here — values no one may have confirmed. Nothing is said for a form with none.
   */
  private renderOutside() {
    const refs = this.counts?.formRefs ?? []
    return (this.counts?.export.forms ?? [])
      .filter((f) => f.outside > 0)
      .map((f) => {
        const ref = refs[f.form - 1]
        return html`<p class="message outside">${strings.learningOutside(this.names.get(ref) ?? ref, f.outside, f.confirmed)}</p>`
      })
  }

  /**
   * Weekly counts to hand over by hand: numbers only. Which number is which form is shown here, to the
   * person who can see the vault anyway, and is not part of what is copied.
   */
  private renderCounts() {
    const counts = this.counts?.export
    if (!counts || counts.counts.length === 0) return nothing
    const text = JSON.stringify(counts, null, 2)
    const refs = this.counts?.formRefs ?? []
    return html`<details class="counts">
      <summary>${strings.countsTitle}</summary>
      <p class="message">${strings.countsHelp}</p>
      <ul class="legend">
        ${refs.map((ref, i) => {
          const fields = this.templates.find((t) => t.ref === ref)?.suggest ?? []
          return html`<li>${strings.countsForm(i + 1, this.names.get(ref) ?? ref, fields.map((f) => this.fieldLabel(ref, f)))}</li>`
        })}
      </ul>
      <pre>${text}</pre>
      <dc-button size="sm" variant="secondary" @click=${() => void this.copy(text)}>${strings.countsCopy}</dc-button>
      ${this.copied === 'no'
        ? nothing
        : html`<span class="secondary" role="status">${this.copied === 'yes' ? strings.countsCopied : strings.countsCopyFailed}</span>`}
    </details>`
  }

  private fieldLabel(template: string, field: string): string {
    return this.templates.find((t) => t.ref === template)?.fields.find((f) => f.name === field)?.label ?? field
  }

  private async copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      this.copied = 'yes'
    } catch {
      this.copied = 'failed' // the text is on screen to select and copy by hand
    }
  }

  /**
   * The prior the field is answered from while its own strengths do not stand — its promise was measured on a sample, not
   * on this vault — or why the template's prior is not used.
   */
  private renderPrior(curve: FieldCurve) {
    return curve.prior ? html`<p class="secondary prior">${strings.learningPrior(curve.prior)}</p>` : nothing
  }

  /**
   * That the field's latest suggestions fell far short of the target, the way to learn it anew from the template's next
   * revision, and the way to its template. Nothing is said otherwise.
   */
  private renderUnkept(curve: FieldCurve) {
    if (!curve.unkept) return nothing
    const open = this.relearn?.template === curve.template && this.relearn.field === curve.field
    return html`<div class="unkept">
        <p><strong>${strings.learningUnkept(curve.unkept)}</strong></p>
        <p class="secondary">${strings.learningUnkeptWhy}</p>
        <div class="actions">
          <dc-button
            size="sm"
            variant="secondary"
            aria-expanded=${open ? 'true' : 'false'}
            ?disabled=${this.relearn?.phase === 'saving'}
            @click=${() => (this.relearn = open ? undefined : { template: curve.template, field: curve.field, phase: 'ask' })}
            >${strings.learningRelearn}</dc-button
          >
          <dc-button size="sm" variant="secondary" @click=${() => this.openTemplate(curve)}>${strings.learningUnkeptOpen}</dc-button>
        </div>
      </div>
      ${open ? this.renderRelearn(curve) : nothing}`
  }

  private openTemplate(curve: FieldCurve) {
    this.dispatchEvent(new CustomEvent('ll-open-template', { detail: { id: templateId(curve.template) }, bubbles: true, composed: true }))
  }

  /**
   * Before anything is written: what learning the field from the template's next revision leaves out, and the template's
   * front matter as it will be written — or, for a revision that is not a whole number, how to write it by hand.
   */
  private renderRelearn(curve: FieldCurve) {
    const relearn = this.relearn!
    const label = this.label(curve)
    const now = templateVersion(curve.template)
    const next = /^\d+$/.test(now) ? String(Number(now) + 1) : undefined
    if (next === undefined) return html`<div class="relearn"><p>${strings.learningRelearnNoNext(label)}</p></div>`
    const leaving = holding(curve.template, curve.field, this.documents)
    const saving = relearn.phase === 'saving'
    return html`<div class="relearn" aria-busy=${saving ? 'true' : 'false'}>
      <p>${strings.learningRelearnAsk(this.names.get(curve.template) ?? curve.template, label, next)}</p>
      <p class="secondary">${strings.learningRelearnWhat(label, leaving, now)}</p>
      <pre>${strings.learningRelearnPreview(now, next, curve.field)}</pre>
      ${relearn.phase === 'failed' ? html`<p class="error" role="alert">${strings.learningRelearnFailed(relearn.reason ?? '')}</p>` : nothing}
      <div class="actions">
        <dc-button size="sm" variant="primary" ?disabled=${saving} @click=${() => void this.learnAnew(curve)}
          >${saving ? strings.learningRelearnSaving(next) : relearn.phase === 'failed' ? strings.learningRelearnRetry : strings.learningRelearnGo(next)}</dc-button
        >
        <dc-button size="sm" variant="secondary" ?disabled=${saving} @click=${() => (this.relearn = undefined)}>${strings.cancel}</dc-button>
      </div>
    </div>`
  }

  /** Writes the template once: its next revision, learning the field from it. The vault's change reloads the view. */
  private async learnAnew(curve: FieldCurve) {
    const path = this.paths.get(curve.template)
    this.relearn = { template: curve.template, field: curve.field, phase: 'saving' }
    try {
      if (path === undefined) throw new Error(strings.learningRelearnNoFile)
      const source = await vault.read(path)
      const next = learnFromNext(source, curve.field)
      if (next === undefined) throw new Error(strings.learningRelearnNoFile)
      await vault.writeIfUnchanged(path, source, next.source)
      this.relearn = undefined
      await this.load()
    } catch (e) {
      this.relearn = { template: curve.template, field: curve.field, phase: 'failed', reason: describeError(e) }
    }
  }

  /** A field its template learns from a later revision than some of its documents: from which, and what is left out. */
  private renderSince(curve: FieldCurve) {
    const revision = this.templates.find((t) => t.ref === curve.template)?.learnFrom?.[curve.field]
    if (revision === undefined) return nothing
    const { learned, unlearned } = learnedSince(curve.template, curve.field, this.documents)
    return html`<div class="since">
      <p><strong>${strings.learningSince(revision, this.label(curve), learned)}</strong></p>
      <p class="secondary">${strings.learningSinceLeft(this.label(curve), unlearned)}</p>
      <dc-button size="sm" variant="secondary" @click=${() => this.openTemplate(curve)}>${strings.learningUnkeptOpen}</dc-button>
    </div>`
  }

  /** What the field's precision is counted on, and the checks that decide it. */
  private renderCounting(curve: FieldCurve) {
    const counting = curve.counting
    return counting ? html`<p class="secondary counting">${strings.learningCounting(counting)}</p>` : nothing
  }

  private renderCurve(curve: FieldCurve) {
    const label = this.label(curve)
    const points = curve.points
    // Nothing decided yet — imported or saved without a suggestion shown. The replay of what is saved is all
    // there is to say, and it is not a decision: it stands apart from the curve that decisions draw.
    if (points.length === 0)
      return html`<section>
        <h2>${strings.learningTitle(this.names.get(curve.template) ?? curve.template, label)}</h2>
        <p class="message">${strings.learningUndecided}</p>
        ${this.renderSince(curve)}${this.renderUnkept(curve)}
        <p class="secondary replay">
          ${curve.replay
            ? strings.learningReplay(curve.replay, !curve.unkept)
            : this.noReplay(curve)}${curve.rechoosing ? ` ${strings.learningRechoosing}` : nothing}
        </p>
        ${this.renderCounting(curve)}${this.renderPrior(curve)}
        ${this.renderDependsOn(curve)}${this.renderSimilar(curve)}${this.renderTyping(curve)}${this.renderClass(curve)}
      </section>`
    const last = points[points.length - 1]
    const recent = Math.min(points.length, WINDOW)
    // The first full window, shown beside the latest once the two no longer overlap.
    const first = points.length >= 2 * WINDOW ? points[WINDOW - 1] : undefined
    return html`<section>
      <h2>${strings.learningTitle(this.names.get(curve.template) ?? curve.template, label)}</h2>
      <div class="figures">
        <span class="headline"
          >${recent < WINDOW ? strings.learningFew(Math.round(last.rate * recent), recent) : strings.learningRate(last.rate, recent)}</span
        >
        ${first ? html`<span class="secondary">${strings.learningFirst(first.rate, WINDOW)}</span>` : nothing}
        <span class="secondary">${strings.learningCounts(curve.accepted, curve.corrected, curve.rejected)}</span>
        ${(curve.bySource ?? []).map(
          (s) =>
            html`<span class="secondary by-source">${strings.learningBySource(s.source, s.decided, s.accepted)}</span>`,
        )}
      </div>
      ${this.renderSince(curve)}${this.renderUnkept(curve)}
      <p class="secondary replay">
        ${curve.replay
          ? strings.learningReplay(curve.replay, !curve.unkept)
          : this.noReplay(curve)}${curve.rechoosing ? ` ${strings.learningRechoosing}` : nothing}
      </p>
      ${this.renderCounting(curve)}${this.renderPrior(curve)}
      ${this.renderDependsOn(curve)}${this.renderSimilar(curve)}${this.renderTyping(curve)}${this.renderClass(curve)}
      ${this.renderChart(curve, label)}
      <details>
        <summary>${strings.learningTable}</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">${strings.learningN}</th>
              <th scope="col">${strings.learningAt}</th>
              <th scope="col">${strings.learningShare}</th>
            </tr>
          </thead>
          <tbody>
            ${points.map(
              (p) => html`<tr>
                <td>${p.n}</td>
                <td>${new Date(p.at).toLocaleString()}</td>
                <td>${Math.round(p.rate * 100)}%</td>
              </tr>`,
            )}
          </tbody>
        </table>
      </details>
    </section>`
  }

  /** One series: the share over decisions, 0–100%, with the latest value labelled at its end. */
  private renderChart(curve: FieldCurve, label: string) {
    const points = curve.points
    const span = Math.max(points.length - 1, 1)
    const x = (i: number) => PAD.left + ((W - PAD.left - PAD.right) * (points.length === 1 ? 0.5 : i / span))
    const y = (rate: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - rate)
    const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.rate).toFixed(1)}`).join(' ')
    const last = points[points.length - 1]
    const step = (W - PAD.left - PAD.right) / Math.max(points.length, 1)
    return html`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label=${strings.learningChart(label)}>
      ${[0, 0.5, 1].map(
        (r) => svg`<line class="grid" x1=${PAD.left} x2=${W - PAD.right} y1=${y(r)} y2=${y(r)}></line>
          <text class="axis" x=${PAD.left - 6} y=${y(r) + 4} text-anchor="end">${r * 100}%</text>`,
      )}
      ${points.length > 1 ? svg`<path class="line" d=${path}></path>` : nothing}
      <circle class="end" cx=${x(points.length - 1)} cy=${y(last.rate)} r="4.5"></circle>
      <text class="value" x=${x(points.length - 1) + 10} y=${y(last.rate) + 4}>${Math.round(last.rate * 100)}%</text>
      ${points.map(
        (p, i) => svg`<rect class="hit" x=${x(i) - step / 2} y=${PAD.top} width=${step} height=${H - PAD.top - PAD.bottom}>
          <title>${strings.learningPoint(p.n, p.rate)}</title>
        </rect>`,
      )}
    </svg>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'll-learning': LlLearning
  }
}
