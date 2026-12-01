import { expect, test } from 'vitest'
import { aeroSubscriptionClaudeEnv } from './aero-claude-child-env'

test('a quota-bound Claude child keeps only model choices and harmless limits', () => {
  const removed = [
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_BASE_URL',
    'ANTHROPIC_CUSTOM_HEADERS',
    'ANTHROPIC_PROFILE',
    'ANTHROPIC_UNIX_SOCKET',
    'ANTHROPIC_SMALL_FAST_MODEL_AWS_REGION',
    'AWS_BEARER_TOKEN_BEDROCK',
    'CLAUDE_CONFIG_DIR',
    'CLAUDE_SECURESTORAGE_CONFIG_DIR',
    'CLAUDE_CODE_USE_MANTLE',
    'CLAUDE_CODE_OAUTH_TOKEN',
    'CLAUDE_CODE_RUNNER_MODEL_SOCKET',
    'CLAUDE_CODE_FORCE_WINDOWS_CREDMAN',
    'CLAUDE_CODE_MESSAGING_TOKEN',
    'CLAUDECODE'
  ]
  const kept = [
    'ANTHROPIC_MODEL',
    'ANTHROPIC_DEFAULT_FABLE_MODEL_NAME',
    'CLAUDE_CODE_USE_POWERSHELL_TOOL',
    'CLAUDE_CODE_GIT_BASH_PATH',
    'CLAUDE_CODE_MAX_OUTPUT_TOKENS',
    'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
    'CLAUDE_CODE_CLIENT_CERT',
    'HTTPS_PROXY',
    'PATH'
  ]
  const env = Object.fromEntries([...removed, ...kept].map((name) => [name, '1']))
  expect(Object.keys(aeroSubscriptionClaudeEnv(env, 'linux')).sort()).toEqual(kept.sort())
  expect(aeroSubscriptionClaudeEnv({ claude_config_dir: 'x', Path: 'p' }, 'win32')).toEqual({
    Path: 'p'
  })
  expect(aeroSubscriptionClaudeEnv({ claude_config_dir: 'x' }, 'linux')).toEqual({
    claude_config_dir: 'x'
  })
})
