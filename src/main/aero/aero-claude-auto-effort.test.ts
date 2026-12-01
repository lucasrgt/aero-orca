import { describe, expect, it, vi } from 'vitest'
import type { ClaudeSession } from '../claude/structured/claude-structured-session-state'
import type { ClaudeStructuredLaunch } from '../claude/structured/launch/claude-structured-launch-resolution'
import { claudeStructuredSpawnOptions } from '../claude/structured/launch/claude-structured-spawn-options'
import { applyClaudeMessageOptions } from '../claude/structured/launch/claude-structured-message-options'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import {
  aeroClaudeAutoEffortShown,
  aeroClaudeLaunchOptions,
  aeroClaudeMessageOptions,
  forgetAeroClaudeAutoEffort
} from './aero-claude-auto-effort'

const judge = vi.hoisted(() => ({ answer: 'medium', runs: 0 }))
vi.mock('../text-generation/agent-generation-request', () => ({
  runGenerationRequest: async () => {
    judge.runs += 1
    return { success: true, rawOutput: judge.answer }
  }
}))

const launch: ClaudeStructuredLaunch = {
  pathToClaudeCodeExecutable: "/opt/o'brien/claude",
  prefixArgs: [],
  cwd: '/work/repo',
  env: { CLAUDE_CONFIG_DIR: '/accounts/work' },
  claudeConfigDir: '/accounts/work',
  options: { extraArgs: {} },
  providerSessionId: 'provider-session',
  resumeLeafUuid: null,
  resumesTranscript: false,
  cliFlag: async () => 'supported',
  continuesChain: false
}

const spawnEffort = (saved: Readonly<Record<string, string>> | undefined) =>
  claudeStructuredSpawnOptions({
    launch: { options: {}, resumesTranscript: true },
    saved,
    effortFlag: 'supported',
    flagSettingsControl: 'supported'
  }).sdkOptions.effort

const message = (text: string): AgentJournalMessageItem => ({
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text }]
})

/** Records the effort Claude is asked to run; the real option writer runs against it. */
function liveSession() {
  const applied: unknown[] = []
  const fake = {
    appliedInputOptions: new Map<string, string>(),
    options: new Map<string, string>(),
    confirmedOptions: new Set<string>(),
    reportedOptions: {},
    optionMutationSequence: 0,
    reportedModelMutation: 0,
    flagSettingsControl: 'supported',
    translator: null,
    connection: {
      closed: false,
      applyFlagSettings: async (settings: { effortLevel?: string }) => {
        applied.push(settings.effortLevel)
      },
      getSettings: async () => null
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the option writer reads only these fields for an effort-only send with no interaction mode.
  return { session: fake as unknown as ClaudeSession, applied }
}

async function send(sessionId: string, body: AgentJournalMessageItem, typed = body) {
  const { session, applied } = liveSession()
  const options = await aeroClaudeMessageOptions(
    { sessionId, body, typedBody: typed },
    async () => true,
    { effort: 'auto' }
  )
  await applyClaudeMessageOptions(session, options ?? {}, undefined)
  return applied
}

describe('Claude Auto effort seams', () => {
  it('never launches, resumes or sends auto', async () => {
    const sessionId = 'chat-launch'
    const saved = aeroClaudeLaunchOptions(sessionId, launch, { model: 'opus', effort: 'auto' })
    expect(spawnEffort(saved)).toBe('high')

    judge.answer = 'medium'
    expect(await send(sessionId, message('refactor the auth module'))).toEqual(['medium'])
    expect(aeroClaudeAutoEffortShown(sessionId, 'auto')).toBe('medium')
    expect(spawnEffort(aeroClaudeLaunchOptions(sessionId, launch, { effort: 'auto' }))).toBe(
      'medium'
    )

    forgetAeroClaudeAutoEffort(sessionId)
    expect(aeroClaudeAutoEffortShown(sessionId, 'auto')).toBeUndefined()
    expect(spawnEffort(aeroClaudeLaunchOptions(sessionId, launch, { effort: 'auto' }))).toBe('high')
  })

  it('judges only what the person typed; commands keep the pick', async () => {
    const sessionId = 'chat-typed'
    aeroClaudeLaunchOptions(sessionId, launch, { effort: 'auto' })
    const before = judge.runs
    const carried = message('earlier interrupted request about a big migration\n\nok')
    expect(await send(sessionId, carried, message('ok'))).toEqual(['high'])
    expect(await send(sessionId, message('/compact keep the plan'))).toEqual(['high'])
    expect(judge.runs).toBe(before)
  })

  it('leaves explicit picks alone and skips the judge without live effort control', async () => {
    const sessionId = 'chat-explicit'
    aeroClaudeLaunchOptions(sessionId, launch, { effort: 'max' })
    const options = { effort: 'low' }
    const body = message('fix it')
    expect(await aeroClaudeMessageOptions({ sessionId, body }, async () => true, options)).toBe(
      options
    )
    const before = judge.runs
    expect(
      await aeroClaudeMessageOptions({ sessionId, body }, async () => false, {
        model: 'opus',
        effort: 'auto'
      })
    ).toEqual({ model: 'opus' })
    expect(judge.runs).toBe(before)
    expect(aeroClaudeAutoEffortShown(sessionId, 'auto')).toBeUndefined()
  })
})
