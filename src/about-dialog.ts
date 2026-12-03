import { LitElement, css, html, nothing } from 'lit'
import { customElement, property, state } from 'lit/decorators.js'
import { getVersion } from '@tauri-apps/api/app'
import { strings } from './strings.js'
import { about } from './vault-client.js'
import type { Settings } from './settings.js'
import { localDate } from './usage-counts.js'

/**
 * What Lowline is and under which terms: its version, its copyright and license, where its source is, and the
 * notices of the software it ships with — the notices read only when the person opens them. Also what
 * leaves this computer, whether to look for a newer release and whether to send the weekly counts: a change is told as `ll-settings`.
 */
@customElement('ll-about')
export class LlAbout extends LitElement {
  static styles = css`
    dc-dialog {
      --dc-dialog-max-width: 560px;
    }
    h2 {
      margin: 0 0 var(--dc-space-1);
      font-size: 1.1em;
    }
    p {
      margin: 0 0 var(--dc-space-3);
    }
    .muted {
      color: var(--dc-color-text-muted);
    }
    .source {
      user-select: text;
    }
    details {
      margin-bottom: var(--dc-space-3);
    }
    summary {
      cursor: pointer;
    }
    pre {
      max-height: 40vh;
      overflow: auto;
      margin: var(--dc-space-2) 0 0;
      padding: var(--dc-space-2);
      border: 1px solid var(--dc-color-border);
      border-radius: var(--dc-radius-md);
      font-size: 0.85em;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      user-select: text;
    }
    .outbound {
      margin: var(--dc-space-2) 0 0;
    }
    .actions {
      display: flex;
      justify-content: flex-end;
    }
  `

  @property({ type: Boolean }) open = false
  /** This device's settings, as the app holds them; undefined until read. */
  @property({ attribute: false }) settings?: Settings
  /** Opens with what leaves this computer unfolded. */
  @property({ type: Boolean }) outbound = false
  @state() private version?: string
  @state() private notices?: string | 'loading' | 'failed'

  protected updated(changed: Map<string, unknown>) {
    if (changed.has('open') && this.open && this.version === undefined)
      getVersion().then(
        (v) => (this.version = v),
        () => (this.version = ''),
      )
  }

  private async showNotices() {
    if (this.notices !== undefined && this.notices !== 'failed') return
    this.notices = 'loading'
    try {
      this.notices = await about.notices()
    } catch {
      this.notices = 'failed'
    }
  }

  private change(to: Partial<Settings>) {
    if (!this.settings) return
    const settings: Settings = { ...this.settings, ...to }
    this.dispatchEvent(new CustomEvent<Settings>('ll-settings', { detail: settings, bubbles: true, composed: true }))
  }

  private close() {
    this.open = false
    this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }))
  }

  render() {
    const notices = this.notices
    return html`<dc-dialog aria-label=${strings.about} .open=${this.open} @close=${() => this.close()}>
      <h2>${strings.appName}</h2>
      <p class="muted">${this.version ? strings.aboutVersion(this.version) : nothing} · ${strings.aboutCopyright}</p>
      <p>${strings.aboutLicense}</p>
      <p>${strings.aboutSource}: <a class="source" href=${strings.aboutSourceUrl}>${strings.aboutSourceUrl}</a></p>
      ${this.settings
        ? html`<p>
            <dc-checkbox
              .checked=${this.settings.checkForUpdates}
              @change=${(e: Event) => this.change({ checkForUpdates: (e.target as HTMLInputElement).checked })}
              >${strings.aboutCheckUpdates}</dc-checkbox
            >
          </p>
          <p>
            <dc-checkbox
              name="send-counts"
              .checked=${this.settings.sendCountsFrom !== null}
              @change=${(e: Event) => this.change({ sendCountsFrom: (e.target as HTMLInputElement).checked ? localDate(new Date()) : null })}
              >${strings.aboutSendCounts}</dc-checkbox
            >
          </p>`
        : nothing}
      <details ?open=${this.outbound}>
        <summary>${strings.aboutOutbound}</summary>
        ${strings.aboutOutboundText.map((line) => html`<p class="outbound">${line}</p>`)}
      </details>
      <details @toggle=${(e: Event) => (e.target as HTMLDetailsElement).open && void this.showNotices()}>
        <summary>${strings.aboutNotices}</summary>
        ${notices === undefined || notices === 'loading'
          ? html`<p class="muted" role="status">${strings.aboutNoticesLoading}</p>`
          : notices === 'failed'
            ? html`<p class="muted" role="status">${strings.aboutNoticesFailed}</p>`
            : html`<pre>${notices}</pre>`}
      </details>
      <div class="actions"><dc-button variant="secondary" @click=${() => this.close()}>${strings.aboutClose}</dc-button></div>
    </dc-dialog>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'll-about': LlAbout
  }
}
