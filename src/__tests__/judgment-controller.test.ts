// What a save records about the suggestions shown: only what was in view when the person decided, and nothing lost when
// recording fails.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FieldValues } from '../documents.js'
import type { AbstainReplay, Suggestion, TemplateSnapshot } from '../projection.js'

/** The sidecar's answers, by field, in the order they are asked for; a field with none left abstains. */
const answers = vi.hoisted(() => new Map<string, Suggestion[]>())
/** An answer the test holds back until it says so, by field. */
const held = vi.hoisted(() => new Map<string, Promise<Suggestion>>())
/** Events recorded, and whether the next recording fails. */
const recorded = vi.hoisted(() => ({ events: [] as { field: string; kind: string }[], failNext: false }))

vi.mock('../vault-client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../vault-client.js')>()
  return {
    ...actual,
    vault: {
      ...actual.vault,
      recordEvent: async (event: { field: string; kind: string }) => {
        if (recorded.failNext) {
          recorded.failNext = false
          throw new Error('disk full')
        }
        recorded.events.push({ field: event.field, kind: event.kind })
      },
      recordPresentation: async () => {},
    },
    host: {
      ...actual.host,
      suggest: async (_template: string, field: string) =>
        held.get(field) ?? answers.get(field)?.shift() ?? ({ value: null, mode: 'abstain', source: null, reason: null } satisfies Suggestion),
    },
  }
})

const { JudgmentController } = await import('../judgment-controller.js')

const template = {
  ref: 't',
  fields: [
    { name: 'kind', label: '분류', type: 'select', options: ['부품', '설정'], multiple: false },
    { name: 'note', label: '메모', type: 'text', options: [], multiple: false },
  ],
  suggest: ['kind'],
  schema: {},
} as unknown as TemplateSnapshot

const suggestion = (value: string): Suggestion => ({ value, mode: 'key', source: '메모: x' })

function setUp() {
  let values: FieldValues = {}
  const controller = new JudgmentController(
    { addController() {}, removeController() {}, requestUpdate() {}, updateComplete: Promise.resolve(true) },
    { draft: () => ({ templateRef: 't', id: 'd1' }), values: () => values, asRead: (v) => v, sourceOf: () => '', hasCases: () => false },
  )
  controller.template = template
  const ask = () => (controller as unknown as { suggest(): Promise<void> }).suggest()
  return { controller, ask, set: (next: FieldValues) => (values = next) }
}

beforeEach(() => {
  answers.clear()
  held.clear()
  recorded.events = []
  recorded.failNext = false
})

describe('a suggestion that leaves the screen', () => {
  it('is not corrected by a value entered after asking again found none', async () => {
    const { controller, ask, set } = setUp()
    answers.set('kind', [suggestion('부품')])
    await ask()
    expect(controller.suggestions.get('kind')?.value).toBe('부품')
    // Another field changes; asked again, the sidecar has nothing for it now.
    set({ note: 'y' })
    await ask()
    expect(controller.suggestions.has('kind')).toBe(false)
    set({ note: 'y', kind: '설정' })
    await controller.saved('d1')
    expect(recorded.events).toEqual([])
  })

  it('is corrected when the person picks another value while asking again is under way', async () => {
    const { controller, ask, set } = setUp()
    answers.set('kind', [suggestion('부품')])
    await ask()
    let answer!: (s: Suggestion) => void
    held.set('kind', new Promise((resolve) => (answer = resolve)))
    set({ note: 'y' })
    const again = ask()
    // Picked with '부품' still in view; the answer that now has none comes after.
    set({ note: 'y', kind: '설정' })
    answer({ value: null, mode: 'abstain', source: null, reason: null })
    await again
    await controller.saved('d1')
    expect(recorded.events).toEqual([{ field: 'kind', kind: 'correct' }])
  })

  it('is still recorded as rejected when asking again fails', async () => {
    const { controller, ask, set } = setUp()
    answers.set('kind', [suggestion('부품')])
    await ask()
    controller.reject('kind')
    held.set('kind', Promise.reject(new Error('sidecar gone')))
    set({ note: 'y' })
    await ask()
    await controller.saved('d1')
    expect(recorded.events).toEqual([{ field: 'kind', kind: 'reject' }])
  })

  it('is corrected when the person picks another value while it is shown', async () => {
    const { controller, ask, set } = setUp()
    answers.set('kind', [suggestion('부품')])
    await ask()
    set({ kind: '설정' })
    await controller.saved('d1')
    expect(recorded.events).toEqual([{ field: 'kind', kind: 'correct' }])
  })
})

describe('recording what a save confirmed', () => {
  it('fails without losing the event: the next save records it', async () => {
    const { controller, ask, set } = setUp()
    answers.set('kind', [suggestion('부품')])
    await ask()
    controller.take('kind')
    set({ kind: '부품' })
    recorded.failNext = true
    await expect(controller.saved('d1')).rejects.toThrow('disk full')
    expect(recorded.events).toEqual([])
    await controller.saved('d1')
    expect(recorded.events).toEqual([{ field: 'kind', kind: 'accept' }])
    // Recorded once: saving again says nothing more.
    await controller.saved('d1')
    expect(recorded.events).toHaveLength(1)
  })
})

describe('a field with no suggestion', () => {
  it('says how many documents confirmed it as the sidecar counted them for the reason', async () => {
    const { controller, ask } = setUp()
    answers.set('kind', [{ value: null, mode: 'abstain', source: null, reason: 'below-target', confirmed: 15 }])
    await ask()
    expect(controller.fieldStates().kind?.note).toContain('확정한 15건으로는')
  })

  it('says how far the replay came against what a suggestion waits for, in the sidecar\'s numbers', async () => {
    const { controller, ask } = setUp()
    const waits = { minimum: 10, target: 0.8 }
    type Came = Pick<AbstainReplay, 'chosenOn' | 'answered' | 'precision'> & Partial<Pick<AbstainReplay, 'reached'>>
    const note = async (replay: Came | null, reason: 'below-target' | 'no-history' = 'below-target', confirmed = 15) => {
      answers.set('kind', [{ value: null, mode: 'abstain', source: null, reason, confirmed, replay: replay && { ...waits, reached: null, ...replay } }])
      await ask()
      return controller.fieldStates().kind?.note
    }
    expect(await note({ chosenOn: 14, answered: 12, precision: 0.5 })).toContain('저장된 기록 14건을 다시 맞혀 보니 함께 확정된 값이 12번 답해 50% 맞았습니다. 80% 이상이어야 제안합니다.')
    // At the target overall, yet a band of the answers fell short.
    expect(await note({ chosenOn: 20, answered: 15, precision: 0.87 })).toContain('15번 답해 87% 맞았지만, 그 가운데 일부 구간이 80%에 못 미쳐')
    expect(await note({ chosenOn: 6, answered: null, precision: null })).toContain('답한 것이 아직 10번에 못 미칩니다. 적어도 10번 답하고 그중 80% 이상 맞아야 제안합니다.')
    expect(await note({ chosenOn: 9, answered: null, precision: null, reached: 6 })).toContain('저장된 기록 9건을 다시 맞혀 보니 함께 확정된 값이 아직 6번 답한 셈입니다. 적어도 10번 답하고 그중 80% 이상 맞아야 제안합니다.')
    expect(await note({ chosenOn: null, answered: null, precision: null }, 'below-target', 3)).toContain('확정한 3건으로는 아직 저장된 기록을 다시 맞혀 보지 않았습니다.')
    expect(await note({ chosenOn: null, answered: null, precision: null }, 'no-history', 0)).toContain('저장할 때마다 배웁니다. 저장된 기록을 순서대로 다시 맞혀 보아 함께 확정된 값이 적어도 10번 답하고 그중 80% 이상 맞아야 제안합니다.')
    // The replay ran over the saved records, which can be more than the documents that confirmed this field: another
    // program's values are held but confirm nothing.
    const replayed = await note({ chosenOn: 30, answered: null, precision: null }, 'no-history', 0)
    expect(replayed).not.toContain('확정한 30건')
    // Never a count of documents to reach: how many it takes depends on what they hold.
    expect(await note({ chosenOn: 14, answered: 12, precision: 0.5 })).not.toMatch(/\d+건 (더|남)/)
  })
})
