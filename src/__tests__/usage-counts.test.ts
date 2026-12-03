import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls: { cmd: string; args: unknown }[] = []
let sent: string | null = null
const counts = {
  format: 'lowline-weekly-counts/1',
  dwellEdgesSec: [0.5],
  forms: [{ form: 1, confirmed: 30, outside: 0, weeks: 2, perWeek: 15 }],
  counts: ['2026-11-23', '2026-11-30'].map((week) => ({
    week, form: 1, field: 2, presented: 9, accepted: 5, corrected: 1, rejected: 1,
    checked: { entered: 2, held: 1 },
    bySimilarity: { '0.6': { decided: 2, accepted: 1 }, '1.0': { decided: 1, accepted: 1 } },
    bySource: { key: { decided: 4, accepted: 3 }, memory: { decided: 1, accepted: 1 }, proposed: { decided: 1, accepted: 1 }, coarse: { decided: 1, accepted: 0 } },
    byTyped: { '0': { presented: 6, decided: 5, accepted: 4 }, '3+': { presented: 3, decided: 2, accepted: 1 } },
  })),
}
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (cmd: string, args: unknown) => {
    calls.push({ cmd, args })
    return { counts_sent_through: sent, read_presentations: '', read_own_events: '', host_weekly_counts: { formRefs: ['intake@1'], export: counts } }[cmd] ?? null
  },
}))
vi.mock('../vault-snapshot.ts', () => ({ syncVault: async () => ({ templates: [] }) }))

const { countEvents, dueWeeks, localDate, mondayOf, sendDueCounts } = await import('../usage-counts.ts')

beforeEach(() => {
  calls.length = 0
  sent = null
  vi.useFakeTimers({ now: new Date(2026, 11, 9, 10) })
  return () => void vi.useRealTimers()
})

describe('the weeks due', () => {
  it('are the finished ones begun after the person said yes', () => {
    expect(mondayOf('2026-12-06')).toBe('2026-11-30')
    expect(dueWeeks('2026-12-09', '2026-11-24', null)).toEqual(['2026-11-30']) // the week of the yes held days before it
    expect(dueWeeks('2026-12-09', '2026-11-23', null)).toEqual(['2026-11-23', '2026-11-30'])
    expect(dueWeeks('2026-12-09', '2026-12-08', null)).toEqual([])
  })

  it('leave out those sent, and those too long ago', () => {
    expect(dueWeeks('2026-12-09', '2026-01-01', '2026-11-23')).toEqual(['2026-11-30'])
    expect(dueWeeks('2026-12-09', '2026-01-01', '2026-11-30')).toEqual([])
    expect(dueWeeks('2026-12-09', '2026-01-01', null)).toHaveLength(8)
  })

  it('are read in the time of the device', () => expect(localDate(new Date(2026, 0, 5, 0, 30))).toBe('2026-01-05'))
})

describe('the counts sent', () => {
  it('are the events the shell declares, with no date and no name', async () => {
    const events = countEvents(counts as never, ['2026-11-30'], '2026-12-09')
    expect(new Set(events.map((e) => e.fields.weeks_ago))).toEqual(new Set([1]))
    // Read by the shell's own test (`counts.rs`): each is one `diagnostics.json` declares.
    await expect(JSON.stringify(events, null, 2) + '\n').toMatchFileSnapshot('./count-events.json')
  })

  it('are of this device alone, recorded once and then sent', async () => {
    await sendDueCounts('2026-11-20', () => true)
    expect(calls.find((c) => c.cmd === 'host_weekly_counts')?.args).toEqual({ request: { presentations: [], events: [] } })
    expect(calls.find((c) => c.cmd === 'record_counts')?.args).toMatchObject({ through: '2026-11-30' })
    expect(calls.at(-1)?.cmd).toBe('send_counts')

    calls.length = 0
    sent = '2026-11-30'
    await sendDueCounts('2026-11-20', () => true)
    expect(calls.map((c) => c.cmd)).toEqual(['counts_sent_through', 'send_counts'])
  })

  it('are neither recorded nor sent once the person took the yes back, or another vault opened', async () => {
    await sendDueCounts('2026-11-20', () => false)
    expect(calls.some((c) => c.cmd === 'record_counts' || c.cmd === 'send_counts')).toBe(false)
  })
})
