import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { ClaudeProfileRouter } from '../../claude-accounts/profiles/routing/claude-profile-router'
import {
  getClaudeProfileRouter,
  installClaudeProfileRouter
} from '../../claude-accounts/profiles/routing/claude-profile-installed-router'
import { createEmptyRateLimitState } from '../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { bindAeroClaudeAccount, type AeroUsageService } from './aero-claude-binding'

// The host's own admin policy must not decide this test's outcome.
vi.mock('./aero-claude-managed-settings', () => ({ refuseManagedClaudeSettings: async () => {} }))

const cleanup: string[] = []
afterEach(async () => {
  installClaudeProfileRouter(undefined)
  await Promise.all(cleanup.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

function systemUsage(home: string): AeroUsageService {
  let limits: ProviderRateLimits | null = null
  let source: { home: string; provenance: string } | null = null
  type Listener = Parameters<AeroUsageService['onStateChange']>[0]
  const listeners = new Set<Listener>()
  return {
    getState: async () => createEmptyRateLimitState({ claude: limits }),
    onStateChange: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    usageReadingAccount: () => source,
    requestUsageReading: () => {
      setTimeout(() => {
        // ast-grep-ignore: test-no-wall-clock -- the binding compares reading times to the real clock
        const now = Date.now()
        source = { home, provenance: 'system' }
        limits = {
          provider: 'claude',
          session: null,
          weekly: {
            usedPercent: 1,
            windowMinutes: 10080,
            resetsAt: now + 3_600_000,
            resetDescription: null
          },
          status: 'ok',
          updatedAt: now,
          error: null,
          usageMetadata: {
            authProvenance: 'system',
            readingAccount: getClaudeProfileRouter()?.preparation().readingAccount
          }
        }
        const rateLimits = createEmptyRateLimitState({ claude: limits })
        listeners.forEach((listener) => listener({ rateLimits, usageRevision: 1 }))
      })
      return true
    }
  }
}

async function systemDefault(configDir?: string) {
  const root = await mkdtemp(join(tmpdir(), 'aero-claude-binding-'))
  cleanup.push(root)
  const userHome = join(root, 'home')
  const home = configDir ?? join(userHome, '.claude')
  await mkdir(home, { recursive: true })
  const login = JSON.stringify({ oauthAccount: { emailAddress: 'owner@example.com' } })
  await writeFile(
    configDir ? join(configDir, '.claude.json') : join(userHome, '.claude.json'),
    login
  )
  installClaudeProfileRouter(
    new ClaudeProfileRouter({
      dataRoot: join(root, 'orca'),
      userHome,
      env: configDir ? { CLAUDE_CONFIG_DIR: `${configDir}${sep}` } : {},
      getSettings: () => ({
        claudeManagedAccounts: [],
        activeClaudeManagedAccountId: null,
        agentStatusHooksEnabled: false,
        disabledTuiAgents: []
      })
    })
  )
  const inherited = {
    HOME: userHome,
    USERPROFILE: userHome,
    CLAUDE_CONFIG_DIR: join(root, 'elsewhere')
  }
  return { root, home, inherited, usage: systemUsage(home) }
}

test('the runner selects exactly the System default home whose quota was read', async () => {
  const unset = await systemDefault()
  const bound = await bindAeroClaudeAccount(unset.usage, {
    ...unset.inherited,
    ...(process.platform === 'win32' ? { Claude_Config_Dir: join(unset.root, 'other') } : {}),
    CLAUDE_CODE_USE_MANTLE: '1',
    ANTHROPIC_MODEL: 'fixture'
  })
  expect(Object.keys(bound.env).filter((key) => key.toUpperCase() === 'CLAUDE_CONFIG_DIR')).toEqual(
    []
  )
  expect(bound.env.CLAUDE_CODE_USE_MANTLE).toBeUndefined()
  expect(bound.env.ANTHROPIC_MODEL).toBe('fixture')

  const custom = await systemDefault(join(tmpdir(), `aero-custom-claude-${process.pid}`))
  cleanup.push(custom.home)
  if (process.platform === 'darwin') {
    await expect(bindAeroClaudeAccount(custom.usage, custom.inherited)).rejects.toThrow(
      'normalized absolute path'
    )
  } else {
    const literal = await bindAeroClaudeAccount(custom.usage, custom.inherited)
    expect(literal.env.CLAUDE_CONFIG_DIR).toBe(`${custom.home}${sep}`)
  }
})
