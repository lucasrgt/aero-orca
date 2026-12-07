import { expect, it, vi } from 'vitest'
import { CLAUDE_STRUCTURED_AGENT } from '../../../claude/structured/claude-structured-agent-definition'
import type { ClaudeStructuredLaunch } from '../../../claude/structured/launch/claude-structured-launch-resolution'
import { AERO_AUTO_EFFORT_CHOICE } from '../../../../shared/aero/aero-auto-effort'
import {
  aeroClaudeLaunchOptions,
  aeroClaudeMessageOptions,
  forgetAeroClaudeAutoEffort
} from '../../../aero/aero-claude-auto-effort'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../../antigravity/antigravity-acp-launch-spec'
import { OMP_ACP_DIALECT } from '../../../acp/acp-dialects/omp-dialect'
import { acpStructuredAgentDefinition } from '../../../acp/session/acp-structured-agent-definitions'
import { parseAgyModelListing } from '../../../antigravity/antigravity-model-listing'
import { getAgentSessionOptionCatalog } from '../../../../shared/agent-session/options/agent-session-option-catalog'
import {
  applyStructuredAgentSessionOptions,
  createStructuredAgentSessionOptionState
} from '../../../../shared/agent-session/options/structured-agent-session-options'
import { structuredAgentSessionOptionSnapshot } from '../../../../shared/agent-session/options/view/structured-agent-session-option-snapshot'
import { structuredAgentSessionMessageSelection } from '../../../../shared/agent-session/options/view/structured-agent-session-option-view'
import { optionRefreshHost } from '../host/testing/structured-agent-session-option-refresh.test-fixture'

vi.mock('../../../text-generation/agent-generation-request', () => ({
  runGenerationRequest: async () => ({ success: true, rawOutput: 'medium' })
}))

const CLAUDE_LAUNCH: ClaudeStructuredLaunch = {
  pathToClaudeCodeExecutable: 'claude',
  cwd: '/work/repo',
  claudeConfigDir: '/accounts/work',
  options: {},
  providerSessionId: 'provider-session',
  resumeLeafUuid: null,
  resumesTranscript: false,
  cliFlag: async () => 'supported',
  continuesChain: false
}

// `agy models` 1.5.15 lists each level as its own id.
const LISTED = parseAgyModelListing(
  [
    'gemini-4-neon-high\tGemini 4 Neon (High)',
    'gemini-4-neon-medium\tGemini 4 Neon (Medium)',
    'gemini-4-neon-low\tGemini 4 Neon (Low)',
    'gpt-oss-120b-medium\tGPT-OSS 120B (Medium)'
  ].join('\n')
)

function antigravityHost(options: Record<string, string>) {
  const host = optionRefreshHost({
    provider: 'antigravity',
    options,
    definition: acpStructuredAgentDefinition(ANTIGRAVITY_LAUNCH_SPEC)
  })
  host.models = LISTED
  return host
}

async function composer(options: Record<string, string>) {
  const seed = getAgentSessionOptionCatalog('antigravity')!
  const state = applyStructuredAgentSessionOptions(
    createStructuredAgentSessionOptionState('antigravity', seed),
    seed,
    await antigravityHost(options).read()
  )
  const shown = Object.fromEntries(
    structuredAgentSessionOptionSnapshot(state).map((descriptor) => [
      descriptor.id,
      descriptor.kind.type === 'select'
        ? {
            current: descriptor.kind.currentValue,
            choices: descriptor.kind.choices.map((choice) => choice.value),
            settable: descriptor.settable
          }
        : null
    ])
  )
  return { shown, sent: structuredAgentSessionMessageSelection(state) }
}

it('shows a saved level id as its listed family and level, and sends both', async () => {
  const { shown, sent } = await composer({ model: 'gemini-4-neon-high' })
  expect(shown.model).toEqual({
    current: 'gemini-4-neon',
    choices: ['gemini-4-neon', 'gpt-oss-120b-medium'],
    settable: true
  })
  expect(shown.effort).toEqual({
    current: 'high',
    choices: ['low', 'medium', 'high'],
    settable: true
  })
  expect(sent).toEqual({ model: 'gemini-4-neon', effort: 'high' })
  expect((await composer({ model: 'gemini-4-neon-high', effort: 'low' })).sent).toEqual({
    model: 'gemini-4-neon',
    effort: 'low'
  })
})

it('keeps a model the listing does not group as its own row', async () => {
  for (const model of ['gemini-9-ultra-high', 'gpt-oss-120b-medium']) {
    const { shown, sent } = await composer({ model })
    expect(shown.model?.current).toBe(model)
    expect(shown.model?.choices).toContain(model)
    expect(sent.model).toBe(model)
  }
})

it("answers a live Antigravity chat's saved level id as the family row and level", async () => {
  const host = antigravityHost({ model: 'gemini-4-neon-high' })
  const family = host.models.find((row) => row.id === 'gemini-4-neon')!
  host.models = [family]
  host.live = { models: [family], current: { model: 'gemini-4-neon', effort: 'high' } }

  const { current, models } = await host.read()

  expect(models.map((row) => row.id)).toEqual(['gemini-4-neon'])
  expect(current).toMatchObject({
    model: 'gemini-4-neon',
    effort: 'high',
    acceptedInputSources: { model: 'saved', effort: 'saved' }
  })
  expect(host.record.options).toEqual({ model: 'gemini-4-neon-high' })
})

it('names what Auto runs on while the saved Claude choice stays Auto', async () => {
  const host = optionRefreshHost({
    provider: 'claude',
    options: { model: 'opus', effort: 'auto' },
    definition: CLAUDE_STRUCTURED_AGENT
  })
  const opus = {
    id: 'opus',
    label: 'Opus',
    isDefault: false,
    efforts: ['low', 'medium', 'high', 'xhigh'].map((value) => ({ value, label: value })),
    chatEfforts: [AERO_AUTO_EFFORT_CHOICE]
  }
  host.models = [opus]
  aeroClaudeLaunchOptions('session-1', CLAUDE_LAUNCH, { effort: 'auto' })
  const options = await aeroClaudeMessageOptions(
    {
      sessionId: 'session-1',
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'fix the bug' }] }
    },
    async () => true,
    { effort: 'auto' }
  )
  expect(options?.effort).toBe('medium')

  const seed = getAgentSessionOptionCatalog('claude')!
  const state = applyStructuredAgentSessionOptions(
    createStructuredAgentSessionOptionState('claude', seed),
    seed,
    await host.read()
  )
  const effort = structuredAgentSessionOptionSnapshot(state).find((row) => row.id === 'effort')
  expect(effort?.kind.type === 'select' && effort.kind.currentValue).toBe('auto')
  expect(
    effort?.kind.type === 'select' &&
      effort.kind.choices.find((choice) => choice.value === 'auto')?.picked
  ).toBe('medium')
  forgetAeroClaudeAutoEffort('session-1')
})

it('narrows live steering from declared capability and never widens it', async () => {
  const queueOnly = optionRefreshHost({
    provider: 'antigravity',
    options: {},
    definition: acpStructuredAgentDefinition({ ...ANTIGRAVITY_LAUNCH_SPEC, dialect: {} })
  })
  queueOnly.live = { models: [], current: {}, steering: 'inject' }
  expect((await queueOnly.read()).steering).toBe('queue')

  // Antigravity steers with a concurrent session/prompt.
  const agy = antigravityHost({})
  agy.live = { models: [], current: {}, steering: 'inject' }
  expect((await agy.read()).steering).toBe('inject')
  agy.live = { models: [], current: {}, steering: 'queue' }
  expect((await agy.read()).steering).toBe('queue')

  const omp = optionRefreshHost({
    provider: 'omp',
    options: {},
    definition: acpStructuredAgentDefinition({
      ...ANTIGRAVITY_LAUNCH_SPEC,
      agent: 'omp',
      dialect: OMP_ACP_DIALECT
    })
  })
  omp.live = { models: [], current: {}, steering: 'inject' }
  expect((await omp.read()).steering).toBe('inject')
  omp.live = { models: [], current: {}, steering: 'queue' }
  expect((await omp.read()).steering).toBe('queue')
})
