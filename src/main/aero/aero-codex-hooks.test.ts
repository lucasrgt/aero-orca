import { parse as parseToml } from 'smol-toml'
import { describe, expect, it } from 'vitest'
import { aeroCodexHookArgs, aeroCodexHooks, aeroCodexHookThreadConfig } from './aero-codex-hooks'

/** The `-c` overrides read back as Codex does: the key before the first `=`, the rest TOML. */
function readOverrides(args: readonly string[]): Record<string, unknown> {
  const config: Record<string, unknown> = {}
  for (let index = 0; index < args.length; index += 2) {
    expect(args[index]).toBe('-c')
    const override = args[index + 1]!
    const equals = override.indexOf('=')
    config[override.slice(0, equals)] = parseToml(`value = ${override.slice(equals + 1)}`).value
  }
  return config
}

describe('aeroCodexHooks', () => {
  it('trusts each hook by the key and hash Codex 0.161 lists for its session flags', () => {
    // Both hashes are what `hooks/list` reported for these hooks passed with -c (Codex 0.161).
    expect(aeroCodexHooks('C:\\x\\orca-dev.cmd', 'win32')).toEqual([
      {
        event: 'SessionStart',
        command: 'C:/x/orca-dev.cmd aero hook session-start',
        trustKey: 'C:\\<session-flags>\\config.toml:session_start:0:0',
        trustedHash: 'sha256:eba42b40d8e79761d647eb42b88143c447f406fae6132656da04a23c867da496'
      },
      {
        event: 'UserPromptSubmit',
        command: 'C:/x/orca-dev.cmd aero hook prompt-submit',
        trustKey: 'C:\\<session-flags>\\config.toml:user_prompt_submit:0:0',
        trustedHash: 'sha256:638934ee9ab0169993d02bdc78e3f164cc8b756a3849aac002faaaefaeb3b4e9'
      }
    ])
  })

  it('names the session-flags layer by a root path off Windows', () => {
    expect(aeroCodexHooks('/opt/orca/bin/orca', 'linux').map(({ trustKey }) => trustKey)).toEqual([
      '/<session-flags>/config.toml:session_start:0:0',
      '/<session-flags>/config.toml:user_prompt_submit:0:0'
    ])
  })
})

describe('the Codex hook forms', () => {
  it.each([
    ['PowerShell on Windows', 'C:\\x\\orca-dev.cmd', 'win32', 'powershell'],
    ['a posix shell, with a quoted launcher', '/Apps/My Orca/orca', 'darwin', 'posix']
  ] as const)(
    'gives a %s terminal the same hooks as a thread',
    (_name, launcher, platform, shell) => {
      const hooks = aeroCodexHooks(launcher, platform)
      const args = aeroCodexHookArgs(hooks, shell)
      expect(args).not.toBeNull()
      expect(readOverrides(args!)).toEqual(aeroCodexHookThreadConfig(hooks))
    }
  )

  it('declares one trusted command hook per event for a thread', () => {
    const hooks = aeroCodexHooks('/bin/orca', 'linux')
    expect(aeroCodexHookThreadConfig(hooks)).toEqual({
      'hooks.SessionStart': [
        {
          hooks: [{ type: 'command', command: "'/bin/orca' aero hook session-start", timeout: 20 }]
        }
      ],
      'hooks.UserPromptSubmit': [
        {
          hooks: [{ type: 'command', command: "'/bin/orca' aero hook prompt-submit", timeout: 20 }]
        }
      ],
      'hooks.state': {
        [hooks[0]!.trustKey]: { trusted_hash: hooks[0]!.trustedHash },
        [hooks[1]!.trustKey]: { trusted_hash: hooks[1]!.trustedHash }
      }
    })
  })

  it('gives a cmd terminal none: its quoting would leave carets in the trust key', () => {
    expect(aeroCodexHookArgs(aeroCodexHooks('C:\\x\\orca-dev.cmd', 'win32'), 'cmd')).toBeNull()
  })
})
