import { expect, it, vi } from 'vitest'
import { AERO_AUTO_EFFORT_CHOICE } from '#shared/aero/aero-auto-effort'
import { agentSessionConversationView } from '#shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  aeroClaudeLaunchOptions,
  aeroClaudeMessageOptions,
  forgetAeroClaudeAutoEffort
} from '../../../aero/aero-claude-auto-effort'
import { CLAUDE_STRUCTURED_AGENT } from '../../../claude/structured/claude-structured-agent-definition'
import type { ClaudeStructuredLaunch } from '../../../claude/structured/launch/claude-structured-launch-resolution'
import { agentSessionRecordFixture } from '../../testing/agent-session-record-test-fixture'
import type { StructuredAgentSessionMutationContext } from '../operations/structured-agent-session-mutation-context'
import { readStructuredAgentSessionOptions } from './structured-agent-session-options-read'

vi.mock('../../../text-generation/agent-generation-request', () => ({
  runGenerationRequest: async () => ({ success: true, rawOutput: 'medium' })
}))

const SESSION = 'session-1'
const LAUNCH: ClaudeStructuredLaunch = {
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

function readOptions() {
  const record = agentSessionRecordFixture({
    sessionId: SESSION,
    options: { model: 'opus', effort: 'auto' }
  })
  const conversation = {
    child: null,
    params: { provider: 'claude' },
    journal: {
      reads: {
        cursor: async () => null,
        usageLimitCut: async () => null,
        optionsContext: async () => ({ floor: null, goalSource: { goal: null, row: null } })
      },
      submissions: () => []
    }
  }
  const signal = new AbortController().signal
  const opus = {
    id: 'opus',
    label: 'Opus',
    isDefault: false,
    efforts: ['low', 'medium', 'high'].map((value) => ({ value, label: value })),
    chatEfforts: [AERO_AUTO_EFFORT_CHOICE]
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the reader reaches only these ports for a resting chat; no provider process is launched.
  const context = {
    deps: {
      adapter: {},
      agents: {
        definition: () => CLAUDE_STRUCTURED_AGENT,
        capabilities: () => CLAUDE_STRUCTURED_AGENT.capabilities
      },
      store: {
        getRecord: () => record,
        getConversation: () => agentSessionConversationView(record)
      },
      modelCatalog: {
        captureRead: () => ({ retirement: 0, signal, current: () => true }),
        read: async () => ({ origin: 'probe', fetchedAt: 1, models: [opus] })
      }
    },
    serialize: (_sessionId: string, task: () => Promise<unknown>) => task(),
    openConversation: async () => conversation,
    conversation: async () => conversation
  } as unknown as StructuredAgentSessionMutationContext
  return readStructuredAgentSessionOptions(context, SESSION, { readsWithoutModel: true })
}

it('names what Auto runs on while the saved Claude choice stays Auto', async () => {
  aeroClaudeLaunchOptions(SESSION, LAUNCH, { effort: 'auto' })
  const sent = await aeroClaudeMessageOptions(
    {
      sessionId: SESSION,
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'fix the bug' }] }
    },
    async () => true,
    { effort: 'auto' }
  )
  expect(sent?.effort).toBe('medium')
  expect((await readOptions()).current).toMatchObject({ effort: 'auto', reportedEffort: 'medium' })

  forgetAeroClaudeAutoEffort(SESSION)
  expect((await readOptions()).current.reportedEffort).toBeUndefined()
})
