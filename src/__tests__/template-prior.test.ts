import { describe, expect, it } from 'vitest'
import { strings } from '../strings.js'

describe('a template prior, as the person reads it', () => {
  it('says beside a suggestion that its promise was measured on the sample the template carries', () => {
    expect(strings.suggestionPrior(strings.suggestionKey('부서: 영업'), '견본 기록 30건')).toBe(
      '제안 · 함께 확정된 값: 부서: 영업 · 견본 기록에서 잰 약속(견본 기록 30건)',
    )
  })

  it('says on the learning page that a field answered from a template prior is not on its own strengths yet', () => {
    const text = strings.learningPrior({ source: '견본 기록', records: 1015, promise: 0.91, refused: null })
    expect(text).toContain('이 볼트의 기록으로 문턱이 서기 전까지')
    expect(text).toContain('견본 기록 · 1,015건')
    expect(text).toContain('견본에서 잰 약속 91%')
    expect(text).toContain('자기 문턱이 서면 그것으로 바뀝니다')
  })

  it('says why a template prior is not used, and promises nothing then', () => {
    const text = strings.learningPrior({ source: null, records: 0, promise: null, refused: "the prior for '담당' was measured with Gil 0.0.0" })
    expect(text).toContain('견본 문턱을 쓰지 못합니다')
    expect(text).not.toContain('약속')
  })

  it('says nothing of a promise a template prior did not measure', () => {
    expect(strings.learningPrior({ source: '견본', records: 3 })).not.toContain('%')
  })
})
