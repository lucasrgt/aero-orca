import { beforeEach, describe, expect, it, vi } from 'vitest'

type Fact = 'supported' | 'unsupported' | 'unknown'
const state = vi.hoisted(() => {
  const initial: {
    pluginDirs: Fact
    sideloadRefused: boolean
    mcpConfigRefused: boolean
    ownNames: string[]
    resolved: string
  } = {
    pluginDirs: 'supported',
    sideloadRefused: false,
    mcpConfigRefused: false,
    ownNames: [],
    resolved: '/bin/claude'
  }
  return initial
})

vi.mock('./aero-agent-repo', () => ({ hasAeroAgentData: async () => true }))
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
vi.mock('../claude/cli-capabilities/claude-cli-flag-support', () => ({
  CLAUDE_CLI_FLAG_PROBE_BUDGET_MS: 1_500,
  CLAUDE_PLUGIN_DIR_FLAG: { option: '--plugin-dir', firstVersion: '2.0.25' },
  claudeCliFlagSupport: { check: async () => state.pluginDirs }
}))
vi.mock('../claude/configuration/claude-sideload-policy', () => ({
  isClaudeSideloadingRefused: async () => state.sideloadRefused
}))
vi.mock('../ipc/command-path/command-path-resolver', () => ({
  resolveCommandOnLocalPath: async () => state.resolved
}))
vi.mock('../mcp-servers/agent-own-mcp-server-names', () => ({
  agentOwnMcpServerNames: async () => state.ownNames
}))
vi.mock('../mcp-servers/terminal/terminal-mcp-delivery', () => ({
  claudeRefusesMcpConfig: async () => state.mcpConfigRefused
}))

const { withAeroTerminalInjection } = await import('./aero-terminal-injection')

const base = {
  shell: 'posix' as const,
  cwd: '/repo',
  worktreeId: undefined,
  codexHome: null,
  isLocalFreshLaunch: true
}

function run(
  launchAgent: 'claude' | 'codex',
  command: string,
  env: Record<string, string> = {},
  shell: 'posix' | 'powershell' | 'cmd' = 'posix'
) {
  return withAeroTerminalInjection({ ...base, launchAgent, command, env, shell })
}

describe('withAeroTerminalInjection', () => {
  beforeEach(() => {
    state.pluginDirs = 'supported'
    state.sideloadRefused = false
    state.mcpConfigRefused = false
    state.ownNames = []
    state.resolved = '/bin/claude'
  })

  it('splices the plugin and server into a Claude that takes both', async () => {
    expect(await run('claude', 'claude --model x')).toBe(
      "claude '--plugin-dir' '/ud/aero-agent-injection' '--mcp-config=/ud/aero-agent-injection/mcp.json' --model x"
    )
  })

  it('starts the agent unchanged when the injection itself throws', async () => {
    const env = new Proxy(
      {},
      {
        get: () => {
          throw new Error('broken store mapping')
        }
      }
    )
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await run('claude', 'claude --model x', env)).toBe('claude --model x')
    warn.mockRestore()
  })

  it('leaves --plugin-dir out of a Claude too old for it, or not proven new enough', async () => {
    for (const fact of ['unsupported', 'unknown'] as const) {
      state.pluginDirs = fact
      const command = await run('claude', 'claude')
      expect(command).not.toContain('--plugin-dir')
      expect(command).toContain('--mcp-config=')
    }
  })

  it('leaves --mcp-config out when managed settings refuse it', async () => {
    state.mcpConfigRefused = true
    const command = await run('claude', 'claude')
    expect(command).toContain('--plugin-dir')
    expect(command).not.toContain('--mcp-config')
  })

  it('leaves the command alone when neither flag is safe', async () => {
    state.pluginDirs = 'unsupported'
    state.mcpConfigRefused = true
    expect(await run('claude', 'claude --model x')).toBe('claude --model x')
  })

  it('leaves the command alone when managed settings refuse sideloading', async () => {
    state.sideloadRefused = true
    expect(await run('claude', 'claude --model x')).toBe('claude --model x')
  })

  it('adds no server when the user already has one named knowledge, but keeps the hooks', async () => {
    state.ownNames = ['knowledge']
    const command = await run('claude', 'claude')
    expect(command).toContain('--plugin-dir')
    expect(command).not.toContain('--mcp-config')
    state.ownNames = ['knowledge']
    const codex = await run('codex', 'codex')
    expect(codex).not.toContain('mcp_servers.knowledge')
    expect(codex).toContain('hooks.SessionStart=')
  })

  it('does not add a Codex server that a -c override on the command already names', async () => {
    const command = await run('codex', 'codex -c \'mcp_servers.knowledge.url="http://x"\'')
    expect(command).not.toContain('mcp_servers.knowledge.command')
    expect(command?.endsWith('-c \'mcp_servers.knowledge.url="http://x"\'')).toBe(true)
  })

  it('gives Codex the server, then both hooks with their trust, before its own args', async () => {
    const command = (await run('codex', 'codex --model x')) ?? ''
    expect(command.startsWith("codex '-c' 'mcp_servers.knowledge.command=")).toBe(true)
    const at = ['hooks.SessionStart=[{', 'hooks.UserPromptSubmit=[{', 'hooks.state={'].map(
      (override) => command.indexOf(`'-c' '${override}`)
    )
    expect(at.every((index) => index > command.indexOf('mcp_servers.knowledge.args'))).toBe(true)
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(command.endsWith(' --model x')).toBe(true)
  })

  it('adds no Codex hooks to a command that sets hooks of its own', async () => {
    for (const own of ["-c 'hooks.state={}'", "--config='hooks.SessionStart=[]'"]) {
      const command = await run('codex', `codex ${own}`)
      expect(command).toContain('mcp_servers.knowledge.command')
      expect(command).not.toContain('hooks.SessionStart=[{')
    }
  })

  // The batch check only applies on Windows, where the shim's cmd.exe reads `<` as a redirect.
  it.runIf(process.platform === 'win32')(
    'adds the server but no hooks to a Codex that runs through a .cmd shim',
    async () => {
      const named = await run('codex', "& 'C:\\npm\\codex.cmd' --model x", {}, 'powershell')
      expect(named).toContain('mcp_servers.knowledge.command')
      expect(named).not.toContain('hooks.')
      // A bare name that resolves to a .cmd with no .ps1 beside it (a yarn v1 global, say).
      state.resolved = 'C:\\no-such-yarn-bin\\codex.cmd'
      const bare = await run('codex', 'codex', {}, 'powershell')
      expect(bare).toContain('mcp_servers.knowledge.command')
      expect(bare).not.toContain('hooks.')
    }
  )

  it('adds the server but no hooks to a Codex in cmd, whose quoting keeps carets', async () => {
    const command = await run('codex', 'codex', {}, 'cmd')
    expect(command).toContain('mcp_servers.knowledge.command')
    expect(command).not.toContain('hooks.')
  })

  it('rewrites the agent command a setup script runs from its variable, not the script', async () => {
    const env = { ORCA_SEQUENCED_STARTUP_COMMAND: 'claude --resume' }
    const command = await run('claude', 'run-setup.sh', env)
    expect(command).toBe('run-setup.sh')
    expect(env.ORCA_SEQUENCED_STARTUP_COMMAND).toContain("'--plugin-dir'")
    expect(env.ORCA_SEQUENCED_STARTUP_COMMAND.endsWith('--resume')).toBe(true)
  })
})
