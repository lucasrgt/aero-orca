import { expect, it } from 'vitest'
import { buildAgentSessionContinuationPrompt } from '#shared/agent-session/conversation-context/agent-session-continuation'
import { createStructuredAgentSessionLogger } from './agent-session-wire/host/structured-agent-session-logger'
import type { StructuredChatNamingDeps } from './conversation-naming/structured-chat-naming-types'
import { createStructuredChatNamingHandler } from './structured-chat-naming'
import { agentSessionRecordFixture } from './testing/agent-session-record-test-fixture'

const SESSION = 'session-1'

function handOff(sourceTitle: string | null): string {
  return buildAgentSessionContinuationPrompt(
    {
      sourceAgent: 'claude',
      sourceKind: 'chat',
      capturedText: 'user: fix the login redirect',
      sourceWorkingDirectory: '/repo',
      sourceTitle
    },
    'focused'
  )!
}

async function autoName(
  firstPrompt: string,
  settings: ReturnType<StructuredChatNamingDeps['getSettings']> = {}
) {
  let record = agentSessionRecordFixture({ sessionId: SESSION })
  const generatedFrom: string[] = []
  const observe = createStructuredChatNamingHandler({
    getStore: () => ({
      getRecord: (id) => (id === SESSION ? record : null),
      compareAndSetConversationName: async (id, name, expected) => {
        if (id !== SESSION || (record.conversationName ?? null) !== expected) {
          return null
        }
        record = { ...record, conversationName: name ?? undefined }
        return record
      },
      setUserConversationName: async () => {
        throw new Error('not renamed by the user here')
      }
    }),
    getSettings: () => settings,
    readFirstPrompt: async () => firstPrompt,
    readJournalFirstPrompt: async () => firstPrompt,
    workerTaskTitle: () => null,
    generate: async (_record, prompt) => {
      generatedFrom.push(prompt)
      return { name: 'Generated' }
    },
    onNamed: () => {},
    logger: createStructuredAgentSessionLogger(),
    wait: async () => {}
  })
  observe(
    {
      sessionId: SESSION,
      workspaceId: 'workspace-1',
      agent: 'claude',
      status: 'working',
      latestPrompt: firstPrompt,
      updatedAt: 1
    },
    { replay: false, firstInputSubmissionKey: 'submission-1' }
  )
  // Every dependency settles in microtasks, so one macrotask turn finishes the run.
  await new Promise((resolve) => setTimeout(resolve, 0))
  return { name: record.conversationName, generatedFrom }
}

it('names a Claude chat by default, also when the recipe agent or arguments are reset', async () => {
  expect(await autoName('Plan the release')).toEqual({
    name: 'Generated',
    generatedFrom: ['Plan the release']
  })
  for (const recipe of [{ agentId: null }, { agentArgs: '' }]) {
    expect(
      await autoName('Plan the release', {
        sourceControlAi: {
          enabled: true,
          actions: { conversationName: recipe },
          agentId: null,
          selectedModelByAgent: {},
          selectedThinkingByModel: {},
          customAgentCommand: '',
          instructionsByOperation: {}
        }
      })
    ).toEqual({ name: 'Generated', generatedFrom: ['Plan the release'] })
  }
})

it('names an untitled hand-off by default and keeps the title a hand-off carried', async () => {
  expect((await autoName(handOff(null))).name).toBe('Generated')
  expect(await autoName(handOff('Fix the login'))).toEqual({
    name: 'Fix the login',
    generatedFrom: []
  })
})
