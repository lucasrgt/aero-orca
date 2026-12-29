import { expect, it } from 'vitest'
import { SessionMcpTools } from '../../../mcp-servers/session-mcp-tools'
import { NO_LINKED_SKILLS } from '../../../native-chat/native-chat-skill-roots'
import { createClaudeCliFlagSupport } from '../../cli-capabilities/claude-cli-flag-support'
import { claudeBotSessionOptions } from './claude-bot-session-options'
import { resolveClaudeLaunchFlags } from './claude-structured-launch-flags'

async function launchOptions(version: string | null, instructions: string | null) {
  const cliFlags = createClaudeCliFlagSupport({
    probe: async () => version,
    keyOf: async () => '/usr/bin/claude\n1\n/repo',
    budgetMs: 500,
    now: () => 0
  })
  const flags = await resolveClaudeLaunchFlags({ cliFlags }, 'session-1', {
    command: '/usr/bin/claude',
    cwd: '/repo',
    env: {}
  })
  return claudeBotSessionOptions(
    { instructions: async () => instructions },
    NO_LINKED_SKILLS,
    SessionMcpTools.none,
    flags
  )
}

// Per-folder sections in the system prompt stop it caching across folders; before 2.1.268 the
// SDK re-rendered the first message they move to on every request.
it.each([
  ['2.1.346', null, { type: 'preset', preset: 'claude_code', excludeDynamicSections: true }],
  [
    '2.1.268',
    'Bot rules.',
    { type: 'preset', preset: 'claude_code', append: 'Bot rules.', excludeDynamicSections: true }
  ],
  ['2.1.267', null, undefined],
  ['2.1.267', 'Bot rules.', { type: 'preset', preset: 'claude_code', append: 'Bot rules.' }],
  [null, null, undefined],
  [null, 'Bot rules.', { type: 'preset', preset: 'claude_code', append: 'Bot rules.' }]
] as const)(
  'moves dynamic prompt sections only on a proven Claude %s (instructions: %s)',
  async (version, instructions, systemPrompt) => {
    expect((await launchOptions(version, instructions)).systemPrompt).toEqual(systemPrompt)
  }
)
