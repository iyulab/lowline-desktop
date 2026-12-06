import { LitElement, css, html } from 'lit'
import { customElement, property, query, state } from 'lit/decorators.js'
import { strings } from './strings.js'

/**
 * Makes a new document for a reference field to choose: a button that becomes a field for the new document's name.
 * Enter (or the confirm button) asks for it with `ll-new-reference` `{ name }`; the host makes it, chooses it in the
 * field and says what went wrong. Escape (or cancel) closes the field. A new `made` count — the host made one — closes
 * it too.
 */
@customElement('ll-new-reference')
export class LlNewReference extends LitElement {
  static styles = css`
    :host {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--dc-space-2, 0.5rem);
    }
    dc-input {
      width: 16rem;
    }
  `

  /** The reference field's label. */
  @property() label = ''
  /** The name of the template the new document is of. */
  @property() template = ''
  /** How many documents the host has made for the field: each one closes the field. */
  @property({ type: Number }) made = 0
  @state() private editing = false
  @query('dc-input') private input?: HTMLElement & { value: string; focus(): void }

  willUpdate(changed: Map<string, unknown>) {
    if (changed.has('made') && changed.get('made') !== undefined) this.editing = false
  }

  updated(changed: Map<string, unknown>) {
    if (changed.has('editing') && this.editing) this.input?.focus()
  }

  private ask() {
    const name = (this.input?.value ?? '').trim()
    if (!name) return
    this.dispatchEvent(new CustomEvent('ll-new-reference', { detail: { name }, bubbles: true, composed: true }))
  }

  render() {
    if (!this.editing) {
      return html`<dc-button size="sm" variant="ghost" @click=${() => (this.editing = true)}
        >${strings.newReference(this.label, this.template)}</dc-button
      >`
    }
    return html`<dc-input
        aria-label=${strings.newReferenceName(this.template)}
        @keydown=${(e: KeyboardEvent) => {
          if (e.key === 'Enter') this.ask()
          else if (e.key === 'Escape') this.editing = false
        }}
      ></dc-input>
      <dc-button size="sm" variant="secondary" @click=${this.ask}>${strings.newReferenceConfirm}</dc-button>
      <dc-button size="sm" variant="ghost" @click=${() => (this.editing = false)}>${strings.cancel}</dc-button>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'll-new-reference': LlNewReference
  }
}
