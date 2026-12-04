// The weekly counts, sent once a week by an install whose person said yes: what they did with suggestions on this
// device, as numbers. Each finished week goes once, as events `src-tauri/diagnostics.json` declares — the shell writes
// nothing else. Decisions are this device's alone: others who share the vault have not been asked.

import type { SuggestionEvent } from './events.js'
import { parseEvents, parsePresentations } from './events.js'
import { currentRefs, revisedRef } from './template-revision.js'
import { host, vault } from './vault-client.js'
import { syncVault } from './vault-snapshot.js'
import type { WeeklyCounts } from './weekly-counts.js'

/** One event as the shell is asked to write it: a declared name, with every field declared for it. */
export interface CountEvent {
  name: string
  fields: Record<string, number | string>
}

/** A week not sent for this long is let go. */
export const MOST_WEEKS_AGO = 8

const DAY = 86_400_000
const day = (written: string) => Date.parse(`${written}T00:00:00Z`)
const written = (at: number) => new Date(at).toISOString().slice(0, 10)

/** The date `now` is in this device's time, as `YYYY-MM-DD` — the time the weeks are counted in. */
export function localDate(now: Date): string {
  return written(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
}

/** The Monday of the week `date` is in. */
export function mondayOf(date: string): string {
  const at = day(date)
  return written(at - ((new Date(at).getUTCDay() + 6) % 7) * DAY)
}

/**
 * The weeks to send, oldest first, each by its Monday: those finished by `today`, begun after the person said yes
 * (`from`) — what they did before is not sent — and after the last week sent for the vault.
 */
export function dueWeeks(today: string, from: string, sentThrough: string | null): string[] {
  const now = day(mondayOf(today))
  const weeks: string[] = []
  for (let ago = MOST_WEEKS_AGO; ago >= 1; ago--) {
    const week = written(now - ago * 7 * DAY)
    if (week >= from && (sentThrough === null || week > sentThrough)) weeks.push(week)
  }
  return weeks
}

/** The counts of `weeks` as events; a week is said by how many weeks ago it was, so no date is sent but the event's. */
export function countEvents(counts: WeeklyCounts, weeks: readonly string[], today: string): CountEvent[] {
  const now = day(mondayOf(today))
  return counts.counts
    .filter((c) => weeks.includes(c.week))
    .flatMap((c) => {
      const of = { weeks_ago: Math.round((now - day(c.week)) / (7 * DAY)), form: c.form, field: c.field }
      const events: CountEvent[] = [
        {
          name: 'suggestions.week',
          fields: { ...of, presented: c.presented, accepted: c.accepted, corrected: c.corrected, rejected: c.rejected },
        },
      ]
      if (c.checked) events.push({ name: 'suggestions.checked', fields: { ...of, entered: c.checked.entered, held: c.checked.held } })
      for (const [source, n] of Object.entries(c.bySource))
        events.push({ name: 'suggestions.by_source', fields: { ...of, source, decided: n.decided, accepted: n.accepted } })
      for (const [from, n] of Object.entries(c.bySimilarity))
        events.push({ name: 'suggestions.by_similarity', fields: { ...of, tenths: Math.round(Number(from) * 10), decided: n.decided, accepted: n.accepted } })
      for (const [typed, n] of Object.entries(c.byTyped))
        events.push({ name: 'suggestions.by_typed', fields: { ...of, typed: parseInt(typed, 10), presented: n.presented, decided: n.decided, accepted: n.accepted } })
      return events
    })
}

/**
 * Counts and sends the weeks due for the open vault; `still` says whether it is the vault still open, and the person's
 * yes still stands, once they are counted. Nothing of it is shown: a week that could not be counted is tried again the
 * next time the vault opens.
 */
export async function sendDueCounts(from: string, still: () => boolean): Promise<void> {
  const today = localDate(new Date())
  const weeks = dueWeeks(today, from, await vault.countsSentThrough())
  if (weeks.length > 0) {
    const current = currentRefs((await syncVault()).templates)
    const now = <T extends { template?: string }>(made: T): T => (made.template ? { ...made, template: revisedRef(made.template, current) } : made)
    const shown = parsePresentations(await vault.readPresentations()).map(now)
    const decided: SuggestionEvent[] = parseEvents(await vault.readOwnEvents()).map(now)
    const counts = await host.weeklyCounts(shown, decided)
    if (!still()) return
    await vault.recordCounts(countEvents(counts.export, weeks, today), weeks[weeks.length - 1])
  }
  if (still()) await vault.sendCounts()
}
