// A template that learns a field from a later revision (lowline.learn-from): what earlier revisions wrote keeps its
// value, but is marked so the sidecar neither learns it nor counts it — documents and events alike, and the files stay.
import { describe, expect, it, vi } from 'vitest'
import type { VaultEntry } from '../vault-client.js'

const event = (doc: string, template: string | undefined) =>
  JSON.stringify({ at: '2026-12-01T00:00:00.000Z', doc, ...(template ? { template } : {}), field: '담당', kind: 'accept', suggested: '설비1팀', value: '설비1팀', source: 'key', recall: null, similarity: null })
const files: Record<string, string> = {
  '서식/설비 고장.fd.md': '---\nid: fault\nversion: 4\nlowline:\n  suggest: [담당, 긴급]\n  learn-from: { 담당: 4 }\n---\n@설비: [text]\n\n@담당: [select options="설비1팀,설비2팀"]\n\n@긴급: [select options="예,아니오"]',
  '문서/옛 고장.md': '---\ntemplate: fault@3\nlowline:\n  id: f-3\n설비: 3호기\n담당: 설비1팀\n긴급: 예\n---\n',
  '문서/새 고장.md': '---\ntemplate: fault@4\nlowline:\n  id: f-4\n설비: 4호기\n담당: 설비2팀\n긴급: 아니오\n---\n',
  '.lowline/events/pc.jsonl': [event('f-3', 'fault@3'), event('f-4', 'fault@4'), event('f-3', undefined)].join('\n') + '\n',
}
const handed = vi.hoisted(() => [] as { documents: Record<string, unknown>[]; events: Record<string, unknown>[] }[])

vi.mock('../vault-client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../vault-client.js')>()
  const list = (folder: string) => async (): Promise<VaultEntry[]> =>
    Object.keys(files)
      .filter((path) => path.startsWith(folder))
      .map((path) => ({ path, name: path.slice(folder.length), modifiedMs: 1 }))
  return {
    ...actual,
    onVaultChanged: async () => () => {},
    onHostRestarted: async () => () => {},
    vault: {
      ...actual.vault,
      listTemplates: list('서식/'),
      listDocuments: list('문서/'),
      listEvents: list('.lowline/events/'),
      readMany: async (paths: string[]) => paths.map((path) => files[path]),
    },
    host: {
      ...actual.host,
      status: async () => ({ state: 'ready' }),
      ingest: async (snapshot: { documents: Record<string, unknown>[]; events: Record<string, unknown>[] }) => {
        handed.push(snapshot)
        return { appended: 0, retired: 0, projections: [], skipped: [] }
      },
    },
  }
})

const { syncVault } = await import('../vault-snapshot.js')

describe('a field learned from a later revision', () => {
  it('marks what an earlier revision wrote, field by field, and hands the sidecar the marks', async () => {
    await syncVault()
    const { documents, events } = handed[0]
    expect(Object.fromEntries(documents.map((d) => [d.id, d.unlearned]))).toEqual({ 'f-3': ['담당'], 'f-4': undefined })
    expect(documents.find((d) => d.id === 'f-3')!.values).toMatchObject({ 담당: '설비1팀', 긴급: '예' }) // the value stays
    // An event names the revision it was made under; one that names none is placed through its document.
    expect(events.map((e) => [e.doc, e.template, e.unlearned])).toEqual([
      ['f-3', 'fault@4', true],
      ['f-4', 'fault@4', undefined],
      ['f-3', undefined, true],
    ])
  })
})
