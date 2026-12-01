import { describe, expect, it } from 'vitest'
import { createAeroAutoEffort } from './aero-auto-effort'
import {
  AERO_EFFORT_JUDGE_INPUT_CHARS,
  aeroEffortJudgePrompt,
  isAeroEffortFollowUp,
  parseAeroEffortJudgeAnswer
} from './aero-effort-judge-text'

type Answer = string | null

/** A judge that answers in order; `never` hangs past the deadline. */
function judge(answers: Answer[], accounts: Record<string, string | undefined> = {}) {
  let now = 1_000
  let runs = 0
  const auto = createAeroAutoEffort({
    run: () => {
      runs += 1
      const answer = answers.shift() ?? null
      return answer === 'never' ? new Promise(() => {}) : Promise.resolve(answer)
    },
    account: (sessionId) => (sessionId in accounts ? accounts[sessionId] : 'account-a'),
    now: () => now,
    timeoutMs: 20
  })
  return {
    auto,
    runs: () => runs,
    advance: (ms: number) => (now += ms),
    ask: (text: string, sessionId = 's1', signal?: AbortSignal) =>
      auto.resolve({ sessionId, text, signal })
  }
}

describe('Auto effort judge text', () => {
  it('keeps the previous level for approvals and continuations, judges requests', () => {
    for (const text of ['', 'ok', 'k', 'Go ahead!', 'pode ir', '  sim, pode  ', 'LGTM', '👍']) {
      expect(isAeroEffortFollowUp(text), text).toBe(true)
    }
    for (const text of ['1', 'isso aí', 'Faça']) {
      expect(isAeroEffortFollowUp(text), text).toBe(true)
    }
    for (const text of [
      'corrige o bug do login',
      'refactor the auth module',
      'por que o build quebrou?',
      'ok, now add tests for the parser',
      'why?',
      'bug',
      'não'
    ]) {
      expect(isAeroEffortFollowUp(text), text).toBe(false)
    }
  })

  it('truncates long requests to their head and names the previous level', () => {
    const long = `${'x'.repeat(AERO_EFFORT_JUDGE_INPUT_CHARS)}LOST`
    const prompt = aeroEffortJudgePrompt(long, 'medium')
    expect(prompt).toContain('[…truncated]')
    expect(prompt).not.toContain('LOST')
    expect(prompt).toContain('(medium)')
    expect(aeroEffortJudgePrompt('fix typo', undefined)).not.toContain('truncated')
  })

  it('accepts only a single judged level, never max', () => {
    expect(parseAeroEffortJudgeAnswer(' Medium.\n')).toBe('medium')
    expect(parseAeroEffortJudgeAnswer('`xhigh`')).toBe('xhigh')
    for (const raw of ['max', 'ultra', 'auto', 'high or xhigh', '', 'I would say low']) {
      expect(parseAeroEffortJudgeAnswer(raw), raw).toBeUndefined()
    }
  })
})

describe('Auto effort resolution', () => {
  it('uses the fallback for a follow-up without history, without judging', async () => {
    const j = judge(['low'])
    expect(await j.ask('ok')).toBe('high')
    expect(await j.ask('')).toBe('high')
    expect(j.runs()).toBe(0)
  })

  it('judges substantive prompts and keeps the pick for follow-ups', async () => {
    const j = judge(['medium'])
    expect(await j.ask('fix the login bug')).toBe('medium')
    expect(await j.ask('go ahead')).toBe('medium')
    expect(j.runs()).toBe(1)
  })

  it('never runs max: an invalid answer keeps the last pick', async () => {
    const j = judge(['low', 'max', 'ultra'])
    expect(await j.ask('what time is it')).toBe('low')
    expect(await j.ask('audit everything at max')).toBe('low')
    expect(await j.ask('audit everything with a team')).toBe('low')
  })

  it('pauses an account for 30 minutes after three failures in a row', async () => {
    const j = judge([null, 'nonsense', null, 'low'])
    for (const text of ['one task', 'two tasks', 'three tasks', 'four tasks']) {
      expect(await j.ask(text)).toBe('high')
    }
    expect(j.runs()).toBe(3)
    j.advance(30 * 60_000)
    expect(await j.ask('five tasks')).toBe('low')
  })

  it('resets the strikes on a success', async () => {
    const j = judge([null, null, 'medium', null, null, 'low'])
    for (const text of ['a task', 'b task', 'c task', 'd task', 'e task', 'f task']) {
      await j.ask(text)
    }
    expect(j.runs()).toBe(6)
    expect(await j.ask('ok')).toBe('low')
  })

  it('pauses only the failing account', async () => {
    const j = judge([null, null, null, 'xhigh'], { a: 'account-a', b: 'account-b' })
    for (const text of ['one task', 'two tasks', 'three tasks']) {
      await j.ask(text, 'a')
    }
    expect(await j.ask('redesign the sync protocol', 'b')).toBe('xhigh')
    expect(await j.ask('four tasks', 'a')).toBe('high')
    expect(j.runs()).toBe(4)
  })

  it('counts neither an abort nor a chat without a launch as a strike', async () => {
    const j = judge(['never', 'never', 'never', 'medium'], { none: undefined })
    for (const text of ['one task', 'two tasks', 'three tasks']) {
      const stop = new AbortController()
      const asked = j.ask(text, 's1', stop.signal)
      stop.abort()
      expect(await asked).toBe('high')
      expect(await j.ask(text, 'none')).toBe('high')
    }
    expect(await j.ask('four tasks')).toBe('medium')
  })

  it('returns the fallback when the judge passes its deadline', async () => {
    const j = judge(['never'])
    expect(await j.ask('refactor the parser')).toBe('high')
  })

  it('launches and resumes on a concrete level, never auto', async () => {
    const j = judge(['medium'])
    expect(j.auto.concrete('s1', 'auto')).toBe('high')
    await j.ask('fix the login bug')
    expect(j.auto.concrete('s1', 'auto')).toBe('medium')
    expect(j.auto.concrete('s1', 'low')).toBe('low')
    expect(j.auto.shown('s1', 'auto')).toBe('medium')
    expect(j.auto.shown('s1', 'medium')).toBeUndefined()
    j.auto.forget('s1')
    expect(j.auto.concrete('s1', 'auto')).toBe('high')
  })
})
