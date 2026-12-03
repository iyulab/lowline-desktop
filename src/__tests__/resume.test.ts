// Opening the last vault on launch: opened, with where the app was — or, when it cannot be opened, which one and why.
import { describe, expect, it, vi } from 'vitest'

const answer = vi.hoisted(() => ({ current: null as unknown }))

vi.mock('../vault-client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../vault-client.js')>()
  return { ...actual, vault: { ...actual.vault, resume: async () => answer.current } }
})

const { resumeVault } = await import('../vault-snapshot.js')
const info = { root: '/v', name: 'v', templatesDir: '서식', documentsDir: '문서' }

describe('opening the last vault on launch', () => {
  it('hands back the vault and the session read, a session that does not read as nothing', async () => {
    answer.current = { kind: 'opened', vault: info, session: '{"place":"t"}' }
    expect(await resumeVault()).toEqual({ kind: 'opened', vault: info, session: { place: 't' } })
    answer.current = { kind: 'opened', vault: info, session: '{' }
    expect(await resumeVault()).toEqual({ kind: 'opened', vault: info, session: undefined })
  })

  it('says which vault could not be opened and why, and nothing when there was none', async () => {
    const error = { kind: 'not-found', message: 'gone' }
    answer.current = { kind: 'unreachable', path: '/s/팀 볼트', name: '팀 볼트', error }
    expect(await resumeVault()).toEqual({ kind: 'unreachable', name: '팀 볼트', error })
    answer.current = null
    expect(await resumeVault()).toBeNull()
  })
})
