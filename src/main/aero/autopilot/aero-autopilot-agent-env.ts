import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

const CREDENTIALS = /^(?:GH|GITHUB|GITLAB|GLAB|GL|GCM|SSH)_|^(?:GIT_(?:SSH|SSH_COMMAND|ASKPASS))$/i

/**
 * The environment of anything that runs code an unattended agent wrote: no GitHub login, no Git
 * credential helper, no SSH agent. This is not a sandbox: the process still runs as the user.
 */
export async function aeroCredentialFreeEnv(
  env: NodeJS.ProcessEnv,
  scratch: string
): Promise<NodeJS.ProcessEnv> {
  const ghConfig = join(scratch, 'gh-config')
  await mkdir(ghConfig, { recursive: true, mode: 0o700 })
  const settings = [
    // An empty helper clears the ones a repository configured.
    ['credential.helper', ''],
    ['core.askPass', '']
  ]
  return {
    ...Object.fromEntries(
      Object.entries(env).filter(
        ([name]) => !CREDENTIALS.test(name) && !/^GIT_CONFIG_(?:COUNT|KEY|VALUE)/i.test(name)
      )
    ),
    GH_CONFIG_DIR: ghConfig,
    GH_PROMPT_DISABLED: '1',
    // Without any token gh falls back to the operating system's keychain, also with an empty config.
    GH_TOKEN: 'none',
    GH_ENTERPRISE_TOKEN: 'none',
    GCM_INTERACTIVE: 'never',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '',
    GIT_SSH_COMMAND: 'ssh -F none -o IdentityFile=none -o IdentityAgent=none -o BatchMode=yes',
    GIT_CONFIG_COUNT: String(settings.length),
    ...Object.fromEntries(
      settings.flatMap(([key, value], index) => [
        [`GIT_CONFIG_KEY_${index}`, key],
        [`GIT_CONFIG_VALUE_${index}`, value]
      ])
    )
  }
}
