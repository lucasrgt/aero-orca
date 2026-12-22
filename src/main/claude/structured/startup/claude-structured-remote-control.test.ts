import { afterEach, expect, it } from 'vitest'
import type { ClaudeStreamJsonConnection } from '../../claude-stream-json-connection'
import { ClaudeStructuredSessionAdapter } from '../claude-structured-session-adapter'
import { CLAUDE_STRUCTURED_BASE_OPTIONS } from '../launch/claude-structured-launch-resolution'

const SESSION = '00000000-0000-4000-8000-00000000c1a4'
const open: ClaudeStructuredSessionAdapter[] = []

/** A chat whose initialize reply adds `fields`; counts its `remote_control` requests and sends. */
async function openChat(
  fields: Record<string, unknown>,
  answer: () => Promise<unknown> = async () => ({})
) {
  const seen = { remoteControl: 0, sent: 0 }
  const initialization = {
    commands: [],
    output_style: 'default',
    available_output_styles: ['default'],
    models: [],
    account: {},
    ...fields
  }
  const connection: ClaudeStreamJsonConnection = {
    pid: 4245,
    spawned: Promise.resolve(),
    closed: false,
    exitVerdict: { root: 'live', tree: 'live' },
    send: async (_message, authorize) => {
      await authorize?.()
      seen.sent += 1
    },
    close: async () => true,
    interrupt: async () => undefined,
    cancelAsyncMessage: async () => false,
    setModel: async () => {},
    setPermissionMode: async () => {},
    applyFlagSettings: async () => {},
    stopTask: async () => {},
    backgroundTask: async () => false,
    supportedModels: async () => [],
    mcpServerStatus: async () => [],
    initializationResult: async () => initialization,
    getSettings: async () => ({}),
    getContextUsage: async () => ({
      categories: [],
      totalTokens: 0,
      maxTokens: 200_000,
      rawMaxTokens: 200_000,
      percentage: 0,
      model: 'claude-sonnet-4-6',
      isAutoCompactEnabled: true,
      memoryFiles: [],
      mcpTools: [],
      agents: []
    }),
    renameSession: async () => {},
    enableRemoteControl: () => {
      seen.remoteControl += 1
      return answer()
    }
  }
  const adapter = new ClaudeStructuredSessionAdapter({
    resolveLaunch: async () => ({
      pathToClaudeCodeExecutable: '/usr/local/bin/claude',
      options: { ...CLAUDE_STRUCTURED_BASE_OPTIONS, sessionId: SESSION },
      cwd: '/tmp/claude-remote-control',
      claudeConfigDir: '/tmp/claude-remote-control-config',
      providerSessionId: SESSION,
      resumeLeafUuid: null,
      resumesTranscript: false,
      cliFlag: async () => 'supported',
      continuesChain: false
    }),
    openConnection: async () => connection
  })
  open.push(adapter)
  const acquired = await adapter.acquire({
    identity: {
      sessionId: 'chat-1',
      workspaceId: 'workspace-1',
      hostId: 'local',
      agent: 'claude',
      providerHandle: null
    },
    fence: 1,
    spawnToken: 'spawn-1',
    events: { appendItem: () => {}, appendTombstone: () => {}, publish: () => {} }
  })
  await adapter.open({
    sessionId: 'chat-1',
    fence: 1,
    acquisitionGeneration: acquired.acquisitionGeneration,
    signal: new AbortController().signal
  })
  const send = () =>
    adapter.dispatch({
      sessionId: 'chat-1',
      clientMessageId: 'client-1',
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'ship it' }] },
      fence: 1
    })
  return { seen, send }
}

afterEach(async () => {
  await Promise.all(open.splice(0).map((adapter) => adapter.closeSession('chat-1')))
})

it("connects on the user's own auto-connect setting, never without it or on an org default alone", async () => {
  const own = await openChat({ remote_control_auto_enable: true })
  const orgDefault = await openChat({
    remote_control_auto_enable: true,
    remote_control_auto_on_by_default: true
  })
  const unset = await openChat({})

  await own.send()
  await orgDefault.send()
  await unset.send()
  expect([own, orgDefault, unset].map(({ seen }) => seen.remoteControl)).toEqual([1, 0, 0])
})

it('keeps the chat working when Claude refuses Remote Control or never answers', async () => {
  const refused = await openChat({ remote_control_auto_enable: true }, () =>
    Promise.reject(new Error('Remote Control is disabled by your organization'))
  )
  const silent = await openChat(
    { remote_control_auto_enable: true },
    () => new Promise<unknown>(() => {})
  )

  await refused.send()
  await silent.send()
  expect([refused, silent].map(({ seen }) => seen)).toEqual([
    { remoteControl: 1, sent: 1 },
    { remoteControl: 1, sent: 1 }
  ])
})
