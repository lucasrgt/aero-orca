import { readdir, stat } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { claudeManagedSettingsDirectory } from '../../claude/managed-runtime/claude-managed-runtime'
import { loadWindowsNativeRegistry } from '../../windows/windows-native-registry'

const MANAGED_REFUSAL =
  'Admin-managed Claude Code settings are present; they can bill another provider than the measured subscription, so autonomy cannot run on this machine'

const absent = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error.code === 'ENOENT' || error.code === 'ENOTDIR')

/** Policy settings load under every `--setting-sources` and Aero cannot reproduce their merge,
 *  so quota-bound autonomy refuses any source Claude documents instead of judging its contents. */
export async function refuseManagedClaudeSettings(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): Promise<void> {
  const directory = claudeManagedSettingsDirectory(env, platform)
  const dropIns = await readdir(join(directory, 'managed-settings.d')).catch((error: unknown) => {
    if (absent(error)) {
      return []
    }
    throw error
  })
  const files = [
    join(directory, 'managed-settings.json'),
    ...dropIns
      .filter((name) => name.endsWith('.json') && !name.startsWith('.'))
      .map((name) => join(directory, 'managed-settings.d', name))
  ]
  if (platform === 'darwin') {
    const preferences = '/Library/Managed Preferences'
    files.push(
      join(preferences, 'com.anthropic.claudecode.plist'),
      join(preferences, userInfo().username, 'com.anthropic.claudecode.plist')
    )
  }
  for (const file of files) {
    const found = await stat(file).then(
      () => true,
      (error: unknown) => {
        if (absent(error)) {
          return false
        }
        throw error
      }
    )
    if (found) {
      throw new Error(MANAGED_REFUSAL)
    }
  }
  if (platform === 'win32') {
    // Claude reads these values as this same user, so a key this process cannot open binds neither.
    const registry = loadWindowsNativeRegistry()
    for (const root of [registry.HK.LM, registry.HK.CU]) {
      const values = registry.getRegistryKey(root, 'SOFTWARE\\Policies\\ClaudeCode') ?? {}
      if (Object.keys(values).some((name) => name.toLowerCase() === 'settings')) {
        throw new Error(MANAGED_REFUSAL)
      }
    }
  }
}
