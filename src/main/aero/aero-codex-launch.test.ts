import { describe, expect, it, vi } from 'vitest'

type Launch = { args: string[]; threadConfig?: Record<string, unknown>; readOnly?: string }

const state = vi.hoisted(() => {
  const initial: { launch: Launch; isAeroRepo: boolean; ownNames: string[] } = {
    launch: { args: [] },
    isAeroRepo: true,
    ownNames: []
  }
  return initial
})

vi.mock('../runtime/agent-session/launch/structured-agent-launch-composition', () => ({
  composeStructuredLaunch: () => async () => ({ cwd: '/repo', env: {}, ...state.launch })
}))
vi.mock('./aero-agent-repo', () => ({ hasAeroAgentData: async () => state.isAeroRepo }))
vi.mock('../mcp-servers/agent-own-mcp-server-names', () => ({
  agentOwnMcpServerNames: async () => state.ownNames
}))
vi.mock('./aero-agent-injection', async () => {
  const { aeroCodexHooks } = await import('./aero-codex-hooks')
  return {
    prepareAeroAgentInjection: async () => ({
      pluginDir: '/ud/aero-agent-injection',
      mcpConfigPath: '/ud/aero-agent-injection/mcp.json',
      server: { type: 'stdio', command: '/bin/orca', args: ['aero', 'mcp'] },
      codexHooks: aeroCodexHooks('/bin/orca', 'linux')
    })
  }
})

const { composeAeroCodexLaunch } = await import('./aero-codex-launch')
const { aeroCodexHooks, aeroCodexHookThreadConfig } = await import('./aero-codex-hooks')

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked composition ignores its arguments
const composeArgs = [] as never as Parameters<typeof composeAeroCodexLaunch>
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked launch resolver ignores the request
const request = {} as never

const HOOKS = aeroCodexHookThreadConfig(aeroCodexHooks('/bin/orca', 'linux'))
const SERVER = {
  'mcp_servers.knowledge.command': '/bin/orca',
  'mcp_servers.knowledge.args': ['aero', 'mcp']
}

async function threadConfigOf(
  launch: Launch,
  { isAeroRepo = true, ownNames = [] }: { isAeroRepo?: boolean; ownNames?: string[] } = {}
): Promise<Record<string, unknown> | undefined> {
  state.launch = launch
  state.isAeroRepo = isAeroRepo
  state.ownNames = ownNames
  return (await composeAeroCodexLaunch(...composeArgs)(request)).threadConfig
}

describe('composeAeroCodexLaunch', () => {
  it("adds the server and both trusted hooks to a chat's threads in an aero repo", async () => {
    expect(
      await threadConfigOf({ args: [], threadConfig: { 'mcp_servers.bot.command': 'b' } })
    ).toEqual({ 'mcp_servers.bot.command': 'b', ...SERVER, ...HOOKS })
  })

  it('leaves a chat alone outside an aero repo, and a read-only one inside', async () => {
    expect(await threadConfigOf({ args: [] }, { isAeroRepo: false })).toBeUndefined()
    const readOnly = {
      args: [],
      readOnly: 'look-around',
      threadConfig: { 'mcp_servers.x.enabled': false }
    }
    expect(await threadConfigOf(readOnly)).toEqual(readOnly.threadConfig)
  })

  it('keeps the hooks but adds no server when a knowledge server is already named', async () => {
    const cases: [Launch, string[]][] = [
      [{ args: [] }, ['knowledge']],
      [{ args: ['-c', 'mcp_servers.knowledge.url="http://x"'] }, []],
      [{ args: [], threadConfig: { 'mcp_servers.knowledge.url': 'http://x' } }, []]
    ]
    for (const [launch, ownNames] of cases) {
      const config = await threadConfigOf(launch, { ownNames })
      expect(config).not.toHaveProperty(['mcp_servers.knowledge.command'])
      expect(config).toHaveProperty(['hooks.SessionStart'])
    }
  })

  it('adds no hooks when the launch sets hook events of its own', async () => {
    for (const own of ['hooks.SessionStart=[]', 'hooks.state."/h.json:stop:0:0".enabled=false']) {
      expect(await threadConfigOf({ args: ['-c', own] })).toEqual(SERVER)
    }
  })

  it("keeps Orca's hooks-off entries, which the thread's hooks.state table replaces otherwise", async () => {
    const hooksOff = await threadConfigOf({
      args: [
        '-c',
        'hooks.state={"/old.json:stop:0:0"={enabled=false}}',
        '-c',
        'hooks.state={"C:\\\\Users\\\\a\\\\.codex\\\\hooks.json:stop:0:0"={enabled=false}}',
        'app-server'
      ]
    })
    expect(hooksOff).toEqual({
      ...SERVER,
      ...HOOKS,
      // Only the last table: Codex drops the earlier one too.
      'hooks.state': {
        'C:\\Users\\a\\.codex\\hooks.json:stop:0:0': { enabled: false },
        ...HOOKS['hooks.state']
      }
    })
  })

  it("merges the hooks' trust into a thread's own hook state", async () => {
    const config = await threadConfigOf({
      args: [],
      threadConfig: { 'hooks.state': { '/h.json:stop:0:0': { enabled: false } } }
    })
    expect(config?.['hooks.state']).toEqual({
      '/h.json:stop:0:0': { enabled: false },
      ...HOOKS['hooks.state']
    })
  })
})
