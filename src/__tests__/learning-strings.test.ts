import { describe, expect, it } from 'vitest'
import { strings } from '../strings.js'

describe('why a field has no replay', () => {
  const short = { precision: 0.62, answerRate: 0.4, answered: 21, lookups: 52, target: 0.8 }

  it('says how far short of the target the replay came', () => {
    expect(strings.learningNoReplay('below-target', short)).toContain('21건 중 62%만 맞혀 목표 80%에 못 미칩니다')
  })

  it('does not call a replay that reached the target overall short of it: a band within it fell short', () => {
    const text = strings.learningNoReplay('below-target', { ...short, precision: 0.83 })
    expect(text).toContain('합쳐서는 목표 80%에 닿지만, 그 안의 한 구간이 목표에 못 미쳐')
    expect(text).not.toContain('못 미칩니다')
  })

  it('says only that it fell short when the replay found too few to say by how much', () => {
    expect(strings.learningNoReplay('below-target', null)).toContain('목표만큼 맞히는 기준이 없어')
  })

  it('says what a field needs for a suggestion whenever its replay fell short', () => {
    for (const closest of [short, { ...short, precision: 0.83 }, null])
      expect(strings.learningNoReplay('below-target', closest)).toContain('이 칸을 가르는 칸이 서식에 있는지')
    expect(strings.learningNoReplay('few')).not.toContain('가르는 칸')
  })
})

describe('the fields a suggestion rests on', () => {
  it('names them, in the order the replay chose them', () => {
    expect(strings.learningDependsOn(['설비', '유형'])).toContain('설비 · 유형 칸의 값에 기댑니다')
  })
})

describe('how typing did on replay', () => {
  const one = { characters: 1, threshold: 0.4, precision: 0.98, answerRate: 0.9, answered: 54, lookups: 60 }

  it('says, for each number of characters, how often a suggestion came and was right', () => {
    expect(strings.learningTyping([one])).toContain('1글자 뒤 60건 중 90%에 제안, 그중 98% 맞음')
    expect(strings.learningTyping([one, { ...one, characters: 2, lookups: 6 }])).toContain(' · 2글자 뒤 6건 중')
  })

  it('says when no number of characters reached the target', () => {
    expect(strings.learningTyping([])).toContain('치는 동안에도 제안하지 않습니다')
  })
})

describe('what a replay promises', () => {
  const replay = { answerRate: 0.4, precision: 0.88, promise: 0.88, promiseAnswered: 480, promiseOver: 5000, lookups: 1200 }

  it('says no more than the whole replay when the promise agrees with it', () => {
    expect(strings.learningReplay(replay)).toBe('저장된 1200건을 순서대로 다시 물으면 40%에 제안, 그중 88% 맞음')
  })

  it('gives the promise as a floor, with the answers it rests on', () => {
    expect(strings.learningReplay({ ...replay, promise: 0.86 })).toBe(
      '저장된 1200건을 순서대로 다시 물으면 40%에 제안, 그중 88% 맞음 — 앞으로는 적어도 86% 맞으리라 봅니다(제안 480건으로 셈)',
    )
  })

  it('names the latest stretch when the promise rests on it rather than the whole replay', () => {
    expect(strings.learningReplay({ ...replay, lookups: 12000, promise: 0.81, promiseAnswered: 2100 })).toContain(
      '적어도 81% 맞으리라 봅니다(최근 5,000건의 제안 2,100건으로 셈)',
    )
  })
})

describe('a field whose latest suggestions fell far short', () => {
  it('gives the counts and the target, and no longer says what to expect next', () => {
    expect(strings.learningUnkept({ right: 61, judged: 100, target: 0.8 })).toBe('최근 제안 100건 중 61건만 맞았습니다 — 목표는 80%입니다.')
    const replay = { answerRate: 0.4, precision: 0.88, promise: 0.86, promiseAnswered: 480, promiseOver: 5000, lookups: 1200 }
    for (const said of [strings.learningReplay(replay, false), strings.learningClass(replay, false), strings.learningSimilar({ ...replay, offered: true, offeredFrom: 30 }, false)])
      expect(said).toMatch(/그중 88% 맞음$/)
  })
})

describe('what a class promises', () => {
  it('says how often a class was offered where the value was not, and how often it was right', () => {
    const coarse = { answerRate: 0.17, precision: 0.95, promise: 0.95, promiseAnswered: 73, promiseOver: 5000, lookups: 429 }
    expect(strings.learningClass(coarse)).toBe('앞부분(분류): 값을 제안하지 못한 429건 중 17%에 분류를 제안, 그중 95% 맞음')
  })
})
