// A vault whose reference field was a text field once: every reader of the vault sees the document the text stands for,
// and the files stay as they are.
import { describe, expect, it, vi } from 'vitest'
import type { VaultEntry } from '../vault-client.js'

const files: Record<string, string> = {
  '서식/고객.fd.md': '---\nid: customer\nversion: 1\n---\n@이름: [text]',
  '서식/문의.fd.md': '---\nid: inquiry\nversion: 2\n---\n@고객 -> customer: [select]\n\n@내용: [text]',
  '문서/가나상사.md': '---\ntemplate: customer@1\nlowline:\n  id: c-1\n  known-as: [가나상사, ㈜가나상사]\n이름: 가나상사\n---\n@이름: [text]',
  '문서/옛 문의.md': '---\ntemplate: inquiry@1\nlowline:\n  id: q-1\n고객: ㈜가나상사\n내용: 가나상사\n---\n@고객: [text]\n\n@내용: [text]',
  '문서/새 문의.md': '---\ntemplate: inquiry@2\nlowline:\n  id: q-2\n고객: c-1\n---\n@고객 -> customer: [select]\n\n@내용: [text]',
  '문서/모르는 문의.md': '---\ntemplate: inquiry@1\nlowline:\n  id: q-3\n고객: 다라상사\n---\n@고객: [text]\n\n@내용: [text]',
}
const handed = vi.hoisted(() => [] as { documents: Record<string, unknown>[] }[])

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
      listEvents: async () => [],
      readMany: async (paths: string[]) => paths.map((path) => files[path]),
    },
    host: {
      ...actual.host,
      status: async () => ({ state: 'ready' }),
      ingest: async (snapshot: { documents: Record<string, unknown>[] }) => {
        handed.push(snapshot)
        return { appended: 0, retired: 0, projections: [], skipped: [] }
      },
    },
  }
})

const { readVault, syncVault } = await import('../vault-snapshot.js')
const { referringDocuments } = await import('../references.js')

describe('a vault whose reference field was text', () => {
  it('reads each document by the one its text stands for, and one nobody is known as as written', async () => {
    const { documents, templates } = await readVault()
    const customer = Object.fromEntries(documents.map((d) => [d.id, d.values.고객]))
    expect(customer).toEqual({ 'c-1': undefined, 'q-1': 'c-1', 'q-2': 'c-1', 'q-3': '다라상사' })
    expect(documents.find((d) => d.id === 'q-1')!.values.내용).toBe('가나상사') // a text field holding the same text
    const [inquiries] = referringDocuments('c-1', 'customer', templates, documents)
    expect(inquiries.documents.map((d) => d.name).sort()).toEqual(['새 문의', '옛 문의'])
  })

  it('hands the sidecar ids, and not what a document is known as', async () => {
    await syncVault()
    const { documents } = handed[0]
    expect(documents.find((d) => d.id === 'q-1')).toMatchObject({ values: { 고객: 'c-1' } })
    expect(documents.some((d) => 'knownAs' in d || 'writtenWith' in d)).toBe(false)
  })
})
