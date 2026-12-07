import { join, resolve } from 'node:path'

export const AERO_REMOTE_URL = 'https://github.com/lucasrgt/aero-orca.git'
export const AERO_BRANCH = 'main'
export const AERO_EXECUTABLE_NAME = 'Orca.exe'
export const AERO_INSTALL_MARKER_NAME = '.aero-install'
export const AERO_INSTALL_DIR_NAME = 'aero-orca'
export const AERO_UPDATE_WORK_DIR_NAME = 'aero-orca-update'

function localAppData(env) {
  const value = env.LOCALAPPDATA
  if (!value) {
    throw new Error('LOCALAPPDATA is not set; pass --work-dir and --install-dir explicitly')
  }
  return value
}

export function defaultWorkDir(env = process.env) {
  return join(localAppData(env), AERO_UPDATE_WORK_DIR_NAME)
}

export function defaultInstallDir(env = process.env) {
  return join(localAppData(env), 'Programs', AERO_INSTALL_DIR_NAME)
}

export function defaultShortcutPath(env = process.env) {
  if (!env.APPDATA) {
    throw new Error('APPDATA is not set; pass --no-shortcut or --shortcut-path')
  }
  return join(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Aero Orca.lnk')
}

/** Updates come from the fork's own remote only; a URL naming an upstream repository is refused. */
export function assertForkRemote(url) {
  if (/stablyai/i.test(url)) {
    throw new Error(`Refusing to build from an upstream remote: ${url}`)
  }
  return url
}

const VALUE_FLAGS = new Set([
  '--work-dir',
  '--install-dir',
  '--shortcut-path',
  '--repo-url',
  '--branch'
])
const BOOLEAN_FLAGS = new Set(['--install', '--no-shortcut', '--help'])

export function parseUpdateOptions(argv, env = process.env) {
  const values = new Map()
  const flags = new Set()
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (BOOLEAN_FLAGS.has(arg)) {
      flags.add(arg)
    } else if (VALUE_FLAGS.has(arg)) {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`${arg} needs a value`)
      }
      values.set(arg, value)
      index += 1
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  const install = flags.has('--install')
  const noShortcut = flags.has('--no-shortcut')
  return {
    help: flags.has('--help'),
    install,
    noShortcut,
    workDir: resolve(values.get('--work-dir') ?? env.AERO_UPDATE_WORK_DIR ?? defaultWorkDir(env)),
    installDir: resolve(
      values.get('--install-dir') ?? env.AERO_UPDATE_INSTALL_DIR ?? defaultInstallDir(env)
    ),
    shortcutPath:
      install && !noShortcut
        ? resolve(values.get('--shortcut-path') ?? defaultShortcutPath(env))
        : null,
    repoUrl: assertForkRemote(values.get('--repo-url') ?? AERO_REMOTE_URL),
    branch: values.get('--branch') ?? AERO_BRANCH
  }
}

export const USAGE = `Builds Aero Orca from the fork's main branch in an isolated checkout.

  node config/scripts/aero/aero-local-update.mjs [--install] [options]

  --install            move the build into the install directory (first install)
  --install-dir <dir>  default %LOCALAPPDATA%\\Programs\\aero-orca
  --work-dir <dir>     checkout, logs and staged builds; default %LOCALAPPDATA%\\aero-orca-update
  --no-shortcut        with --install, skip the Start menu shortcut
  --shortcut-path <f>  with --install, write the shortcut here
  --repo-url <url>     override the fork remote (never an upstream repository)
  --branch <name>      override the branch (default main)
`
