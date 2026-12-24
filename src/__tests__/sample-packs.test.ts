import { describe, expect, it } from 'vitest'
import { strings } from '../strings.js'
import { documentFrontMatter, referenceProblems, templateProblems } from '../documents.js'
import { templateSnapshot } from '../projection.js'
import { bundledPacks, mainTemplate, packFromFiles, packFromFolder, packTemplates, planPackImport, planRest, readPack, writePack, type PackWriter } from '../sample-packs.js'

const packs = bundledPacks()
const byId = (id: string) => packs.find((p) => p.id === id)!

describe('the sample packs the app carries', () => {
  it('are five, each with its templates', () => {
    expect(packs.map((p) => p.id).sort()).toEqual(['equipment-faults', 'supply-requests', 'tariff-classification', 'visit-counseling', 'work-requests'])
    for (const pack of packs) {
      expect(pack.title).not.toBe(pack.id)
      expect(pack.templates.length).toBeGreaterThan(0)
    }
  })

  it('carry templates that read without a problem, and records of their own templates only', () => {
    for (const pack of packs) {
      const templates = pack.templates.map((t) => ({ ...templateSnapshot(t.source), name: t.name }))
      for (const t of pack.templates) expect(templateProblems(t.source), `${pack.id}/${t.name}`).toEqual([])
      const refs = new Set(templates.map((t) => t.ref))
      for (const record of pack.records) {
        const { template, id } = documentFrontMatter(record.source)
        expect(refs.has(template!), `${pack.id}/${record.name}`).toBe(true)
        expect(id, `${pack.id}/${record.name}`).toMatch(/^[0-9a-f-]{36}$/)
      }
      // A field naming another template names one the pack carries.
      for (const t of pack.templates)
        expect(referenceProblems(t.source, templates.map((s) => ({ ref: s.ref, name: s.name }))), `${pack.id}/${t.name}`).toEqual([])
    }
  })

  it('give every record an id of its own across packs', () => {
    const ids = packs.flatMap((p) => p.records.map((r) => documentFrontMatter(r.source).id))
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('say a judgment about a person comes in off, and the rest start from the vault own records', () => {
    const counseling = packTemplates(byId('visit-counseling'))
    expect(counseling[0].judged).toEqual([{ field: '상담_주제', label: '상담 주제', start: { kind: 'off' } }])
    const requests = packTemplates(byId('work-requests'))
    expect(mainTemplate(requests)?.name).toBe('업무 요청')
    expect(mainTemplate(requests)?.judged).toEqual([{ field: '맡는_팀', label: '맡는 팀', start: { kind: 'own' } }])
    expect(requests.find((t) => t.name === '부서 코드')).toMatchObject({ referred: true, records: 14 })
  })
})

const withPrior = packFromFiles('sampled', [
  { path: 'pack.json', source: '{"title":"견본","group":"업무","blurb":"견본 문턱이 실린 팩"}' },
  {
    path: 'templates/접수.fd.md',
    source: `---
id: sampled
version: 1
lowline:
  prior:
    담당: { scale: 1, keyThreshold: 0.9, promises: { source: 견본 기록 30건, records: 30, key: 0.96 } }
---
@부서: [select options="영업,개발"]
@담당: [radio options="장비,총무" suggest:role=judged]
`,
  },
])

describe('a sample pack carrying a template prior', () => {
  it('says the field starts from the template prior, with where it was measured and what it promises', () => {
    expect(packTemplates(withPrior)[0].judged).toEqual([
      { field: '담당', label: '담당', start: { kind: 'prior', source: '견본 기록 30건', records: 30, promise: 0.96, coarse: null } },
    ])
  })
})

describe('bringing a sample pack in', () => {
  const pack = byId('work-requests')
  const empty = { templates: [], documentIds: new Set<string>() }

  it('writes every template and record into an empty vault', () => {
    const plan = planPackImport(pack, empty)
    expect(plan.templates.map((t) => [t.file.name, t.taken])).toEqual([['부서 코드.fd.md', false], ['업무 요청.fd.md', false]])
    expect(plan.records).toHaveLength(14)
    expect(plan.present).toEqual({ templates: 0, records: 0 })
  })

  it('writes again only what is missing — a template by its id, a record by its document id', () => {
    const half = new Set(pack.records.slice(0, 5).map((r) => documentFrontMatter(r.source).id!))
    const plan = planPackImport(pack, { templates: [{ id: 'pack-department', name: '부서 코드' }], documentIds: half })
    expect(plan.templates.map((t) => t.file.name)).toEqual(['업무 요청.fd.md'])
    expect(plan.records).toHaveLength(9)
    expect(plan.present).toEqual({ templates: 1, records: 5 })
  })

  it('brings a template whose name another template has in beside it, or leaves it and its records out', () => {
    const holds = { templates: [{ id: 'mine', name: '부서 코드' }], documentIds: new Set<string>() }
    expect(planPackImport(pack, holds).templates.find((t) => t.file.name === '부서 코드.fd.md')?.taken).toBe(true)
    const skipped = planPackImport(pack, holds, true)
    expect(skipped.templates.map((t) => t.file.name)).toEqual(['업무 요청.fd.md'])
    expect(skipped.records).toHaveLength(0)
  })

  const writer = (fail?: number): PackWriter & { made: string[] } => {
    const made: string[] = []
    return {
      made,
      templatesDir: '서식',
      documentsDir: '문서',
      create: async (dir, name) => {
        if (made.length === fail) throw { kind: 'io', message: 'locked' }
        made.push(`${dir}/${name}`)
        return `${dir}/${name}`
      },
    }
  }

  it('writes templates before records, saying how far it got', async () => {
    const w = writer()
    const seen: string[] = []
    const result = await writePack(planPackImport(pack, empty), w, (n, total) => seen.push(`${n}/${total}`))
    expect(result).toMatchObject({ kind: 'done', written: 16, templatePaths: ['서식/부서 코드.fd.md', '서식/업무 요청.fd.md'] })
    expect(w.made.slice(0, 2)).toEqual(['서식/부서 코드.fd.md', '서식/업무 요청.fd.md'])
    expect(seen.at(-1)).toBe('16/16')
  })

  it('stops at the first file it cannot write, keeping what it wrote', async () => {
    const result = await writePack(planPackImport(pack, empty), writer(5), () => {})
    expect(result).toMatchObject({ kind: 'failed', written: 5, left: 11, error: { kind: 'io' } })
  })

  it('writes the rest under the choice it was started with, so a template left out is not written numbered after a stop', () => {
    const holds = { templates: [{ id: 'mine', name: '부서 코드' }], documentIds: new Set<string>() }
    const plan = planPackImport(pack, holds, true)
    expect(plan.skip).toBe(true)
    // Stopped after its templates: they are in the vault now, read again before the rest is planned.
    const written = { ...holds, templates: [...holds.templates, ...plan.templates.map((t) => ({ id: t.id, name: t.file.name.replace(/\.fd\.md$/, '') }))] }
    const rest = planRest(pack, written, plan)
    expect(rest.templates).toEqual([])
    expect(rest.records).toEqual([])
    expect(planPackImport(pack, written).templates.map((t) => [t.file.name, t.taken])).toEqual([['부서 코드.fd.md', true]])
  })

  it('stops before the next file once asked to', async () => {
    let n = 0
    const result = await writePack(planPackImport(pack, empty), writer(), () => {}, () => ++n > 3)
    expect(result).toMatchObject({ kind: 'stopped', written: 3, left: 13 })
  })

  it('plans and writes a pack of thousands of records without a file of it twice', async () => {
    const records = Array.from({ length: 2400 }, (_, i) => ({
      path: `records/P-${i}.md`,
      source: `---\ntemplate: pack-department@1\nlowline:\n  id: ${crypto.randomUUID()}\n코드: P-${i}\n---\n`,
    }))
    const big = packFromFiles('big', [...pack.templates.map((t) => ({ path: `templates/${t.name}`, source: t.source })), ...records])
    const w = writer()
    const result = await writePack(planPackImport(big, empty), w, () => {})
    expect(result).toMatchObject({ kind: 'done', written: 2402 })
    expect(new Set(w.made).size).toBe(2402)
  })
})

describe('a pack opened from a folder', () => {
  const work = byId('work-requests')
  const template = work.templates[0]
  const record = work.records[0] ?? byId('equipment-faults').records[0]

  it('reads templates/ and records/ as the app packs are laid out, titled by pack.json', () => {
    const pack = packFromFolder({
      name: '내 팩',
      unread: 0,
      files: [
        { path: 'pack.json', source: '{ "title": "우리 팀 요청" }' },
        { path: `templates/${template.name}`, source: template.source },
        { path: 'loose.md', source: 'not part of a laid-out pack' },
      ],
    })
    expect(pack.title).toBe('우리 팀 요청')
    expect(pack.templates.map((t) => t.name)).toEqual([template.name])
    expect(pack.records).toEqual([])
  })

  it('reads templates and records side by side at the top, titled by the folder', () => {
    const pack = packFromFolder({
      name: '내 팩',
      unread: 0,
      files: [
        { path: template.name, source: template.source },
        { path: record.name, source: record.source },
      ],
    })
    expect(pack.title).toBe('내 팩')
    expect(pack.id).toBe('folder:내 팩')
    expect(pack.templates.map((t) => t.name)).toEqual([template.name])
    expect(pack.records.map((r) => r.name)).toEqual([record.name])
    expect(pack.records[0].source).toBe(record.source)
  })

  it('gives a record without an id one from its name and text, the same each time it is read', () => {
    const bare = '---\ntemplate: x@1\n---\n# 기록\n'
    const read = () => packFromFolder({ name: 'f', unread: 0, files: [{ path: template.name, source: template.source }, { path: 'a.md', source: bare }] })
    const id = documentFrontMatter(read().records[0].source).id
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(documentFrontMatter(read().records[0].source).id).toBe(id)
    const other = packFromFolder({ name: 'f', unread: 0, files: [{ path: 'b.md', source: bare }] })
    expect(documentFrontMatter(other.records[0].source).id).not.toBe(id)
    // Once in the vault, it is found and not written again.
    const plan = planPackImport(read(), { templates: [], documentIds: new Set([id!]) })
    expect(plan.records).toEqual([])
    expect(plan.present.records).toBe(1)
  })

  it('is a pack that says why it cannot be read when its pack.json does not read, instead of throwing', () => {
    for (const source of ['{ "title": ', 'null', '3']) {
      const pack = packFromFiles('broken', [{ path: 'pack.json', source }, { path: `templates/${template.name}`, source: template.source }])
      expect(pack.title).toBe('broken')
      expect(pack.unreadable?.file).toBe('pack.json')
      expect(readPack(pack)).toEqual({ unreadable: pack.unreadable })
    }
  })

  it('names the template that does not read, and reads a sound pack to its templates', () => {
    const broken = packFromFiles('bad-template', [{ path: 'templates/깨진.fd.md', source: '---\nid: [\n---\n' }])
    const read = readPack(broken)
    expect(read.templates).toBeUndefined()
    expect(read.unreadable?.file).toBe('깨진.fd.md')
    expect(readPack(work).templates?.map((t) => t.name)).toEqual(packTemplates(work).map((t) => t.name))
  })

  it('is a pack with no templates when the folder holds none', () => {
    expect(packFromFolder({ name: 'photos', unread: 3, files: [] }).templates).toEqual([])
  })
})

describe('the app packs in the gallery', () => {
  it('stand in the order their pack.json gives, so their groups read work, equipment, counseling, trade', () => {
    expect(packs.map((p) => p.id)).toEqual(['work-requests', 'supply-requests', 'equipment-faults', 'visit-counseling', 'tariff-classification'])
    expect([...new Set(packs.map((p) => p.group))]).toEqual(['업무', '설비', '상담', '무역'])
  })
})

describe('the tariff chapters the classification pack carries', () => {
  const chapters = byId('tariff-classification').records.map((r) => documentFrontMatter(r.source).values as Record<string, string>)

  it('are every chapter but the reserved one, each named', () => {
    const numbers = Array.from({ length: 97 }, (_, i) => String(i + 1).padStart(2, '0')).filter((n) => n !== '77')
    expect(chapters.map((c) => c.류).sort()).toEqual(numbers)
    expect(chapters.every((c) => c.이름.length > 0)).toBe(true)
  })
})

describe('what is said once a pack is in', () => {
  it('says how each judgment field of its form starts suggesting', () => {
    const said = strings.packImported('설비 고장 기록', [
      { label: '고장 코드', start: { kind: 'prior', source: '견본 설비 기록', records: 120, promise: 0.9, coarse: null } },
      { label: '조치', start: { kind: 'own' } },
      { label: '상담 주제', start: { kind: 'off' } },
    ])
    expect(said).toContain('「고장 코드」 칸은 처음부터 제안합니다 — 견본 설비 기록에서 잰 문턱으로')
    expect(said).toContain('「조치」 칸은 이 볼트에서 확정한 기록이 쌓인 뒤부터')
    expect(said).toContain('「상담 주제」 칸은 사람에 관한 판단이라 제안이 꺼진 채')
    expect(strings.packImported('업무 요청 접수', [])).toBe('「업무 요청 접수」을(를) 들였습니다 — 첫 문서를 써 보세요.')
  })
})
