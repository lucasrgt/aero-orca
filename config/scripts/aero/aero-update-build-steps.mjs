import { spawn, spawnSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** The build must not inherit another Orca's profile or Node-mode flags from the launching app. */
export function cleanBuildEnvironment(env = process.env) {
  const clean = { ...env, GIT_TERMINAL_PROMPT: '0' }
  delete clean.ELECTRON_RUN_AS_NODE
  delete clean.ORCA_USER_DATA_PATH
  for (const key of Object.keys(clean)) {
    if (key.startsWith('ORCA_DEV_')) {
      delete clean[key]
    }
  }
  return withWindowsToolchainEnvironment(clean)
}

// Git Bash drops variables whose names contain parentheses, and Visual Studio's developer command needs both
// them and vswhere on PATH to report its version; without them the native toolchain setup gives up.
function withWindowsToolchainEnvironment(env) {
  if (process.platform !== 'win32') {
    return env
  }
  const programFiles = join(`${env.SystemDrive ?? 'C:'}/`, 'Program Files (x86)')
  const installerDir = join(programFiles, 'Microsoft Visual Studio', 'Installer')
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'Path'
  const entries = (env[pathKey] ?? '').split(';').filter(Boolean)
  const needsInstaller =
    existsSync(installerDir) &&
    !entries.some((entry) => entry.toLowerCase() === installerDir.toLowerCase())
  return {
    'ProgramFiles(x86)': programFiles,
    'CommonProgramFiles(x86)': join(programFiles, 'Common Files'),
    ...env,
    [pathKey]: (needsInstaller ? [...entries, installerDir] : entries).join(';')
  }
}

export function runLogged({ command, args, cwd, log, env, shell = false }) {
  return new Promise((resolve, reject) => {
    log(`> ${command} ${args.join(' ')}`)
    const child = spawn(command, args, { cwd, env, shell, windowsHide: true })
    child.stdout.on('data', (chunk) => log(chunk.toString().trimEnd()))
    child.stderr.on('data', (chunk) => log(chunk.toString().trimEnd()))
    child.on('error', reject)
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} ${args[0] ?? ''} exited with ${code}`))
    )
  })
}

function readGit(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true })
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`)
  }
  return result.stdout.trim()
}

/** Clones once, then fetches and hard-resets: the checkout belongs to the updater and keeps no local work. */
export async function syncCheckout({ srcDir, repoUrl, branch, log, env }) {
  if (!existsSync(join(srcDir, '.git'))) {
    rmSync(srcDir, { recursive: true, force: true })
    await runLogged({
      command: 'git',
      args: [
        'clone',
        '--quiet',
        '--depth',
        '1',
        '--branch',
        branch,
        '--single-branch',
        repoUrl,
        srcDir
      ],
      cwd: join(srcDir, '..'),
      log,
      env
    })
  } else {
    await runLogged({
      command: 'git',
      args: ['remote', 'set-url', 'origin', repoUrl],
      cwd: srcDir,
      log,
      env
    })
    await runLogged({
      command: 'git',
      args: ['fetch', '--quiet', '--depth', '1', 'origin', branch],
      cwd: srcDir,
      log,
      env
    })
    await runLogged({
      command: 'git',
      args: ['reset', '--hard', 'FETCH_HEAD'],
      cwd: srcDir,
      log,
      env
    })
    await runLogged({ command: 'git', args: ['clean', '-fd'], cwd: srcDir, log, env })
  }
  const sha = readGit(srcDir, ['rev-parse', 'HEAD'])
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error(`The checkout reported "${sha}" instead of a commit`)
  }
  return sha
}

function available(command, env) {
  const probe = spawnSync(command, ['--version'], {
    cwd: tmpdir(),
    env,
    shell: true,
    windowsHide: true
  })
  return probe.status === 0
}

const COREPACK_PNPM = { command: 'corepack', prefix: ['pnpm'] }
const PLAIN_PNPM = { command: 'pnpm', prefix: [] }

/**
 * A bare global pnpm adds its own environment document to a lockfile that already has one and then
 * refuses it, so installs prefer Corepack. Scripts call nested `pnpm run`, which resolves to the plain
 * pnpm on PATH and fails under a Corepack parent with a different default version, so runs prefer it.
 */
export function chooseInvocations(env) {
  const corepack = available('corepack', env)
  const plain = available('pnpm', env)
  if (!corepack && !plain) {
    throw new Error('Neither pnpm nor corepack was found on PATH')
  }
  return {
    installers: [...(corepack ? [COREPACK_PNPM] : []), ...(plain ? [PLAIN_PNPM] : [])],
    runner: plain ? PLAIN_PNPM : COREPACK_PNPM
  }
}

async function runPnpm({ invocation, args, srcDir, log, env }) {
  await runLogged({
    command: invocation.command,
    args: [...invocation.prefix, ...args],
    cwd: srcDir,
    log,
    env,
    shell: true
  })
}

async function installWithFallback({ installers, args, srcDir, log, env }) {
  let failure = null
  for (const invocation of installers) {
    try {
      await runPnpm({ invocation, args, srcDir, log, env })
      return
    } catch (error) {
      failure = error
      log(`install with ${invocation.command} failed; trying the next package manager`)
    }
  }
  throw failure
}

/** Installs with the lockfiles only, into the checkout's own node_modules, then builds the unpacked app. */
export async function buildUnpackedApp({ srcDir, log, env }) {
  const { installers, runner } = chooseInvocations(env)
  await installWithFallback({
    installers,
    args: ['install', '--frozen-lockfile'],
    srcDir,
    log,
    env
  })
  // The phone web bundle that ships inside the desktop app is built from mobile/'s own workspace.
  await installWithFallback({
    installers,
    args: ['-C', 'mobile', 'install', '--frozen-lockfile'],
    srcDir,
    log,
    env
  })
  rmSync(join(srcDir, 'dist'), { recursive: true, force: true })
  await runPnpm({ invocation: runner, args: ['run', 'build:aero'], srcDir, log, env })
  return join(srcDir, 'dist', 'win-unpacked')
}
