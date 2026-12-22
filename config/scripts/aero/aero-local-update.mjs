import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { constants, setPriority } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  AERO_EXECUTABLE_NAME,
  AERO_INSTALL_MARKER_NAME,
  parseUpdateOptions,
  USAGE
} from './aero-update-options.mjs'
import {
  buildUnpackedApp,
  cleanBuildEnvironment,
  syncCheckout
} from './aero-update-build-steps.mjs'
import {
  acquireBuildLock,
  promoteToStaged,
  readStaged,
  stagedDirFor,
  swapIntoPlace,
  writeJsonAtomically
} from './aero-update-staging.mjs'
import { loadAsarFromCheckout, validateUnpackedBuild } from './aero-update-validate.mjs'
import { writeStartMenuShortcut } from './aero-update-shortcut.mjs'

function createLog(logPath) {
  writeFileSync(logPath, '')
  return (line) => appendFileSync(logPath, `[${new Date().toISOString()}] ${line}\n`)
}

function writeStatus(workDir, status) {
  writeJsonAtomically(join(workDir, 'build-status.json'), status)
}

async function buildStaged({ options, log, env }) {
  const srcDir = join(options.workDir, 'src')
  const sha = await syncCheckout({
    srcDir,
    repoUrl: options.repoUrl,
    branch: options.branch,
    log,
    env
  })
  log(`checkout at ${sha}`)
  const already = readStaged(options.workDir)
  if (already?.sha === sha) {
    log('this commit is already staged')
    return already
  }
  writeStatus(options.workDir, { state: 'building', sha, startedAt: Date.now() })
  const builtDir = await buildUnpackedApp({ srcDir, log, env })
  const version = JSON.parse(readFileSync(join(srcDir, 'package.json'), 'utf8')).version
  const verdict = validateUnpackedBuild({
    dir: builtDir,
    expectedSha: sha,
    expectedVersion: version,
    asar: loadAsarFromCheckout(srcDir)
  })
  if (!verdict.ok) {
    throw new Error(`Validation failed: ${verdict.problems.join('; ')}`)
  }
  promoteToStaged({ builtDir, workDir: options.workDir, sha, version })
  log(`staged ${sha} (version ${version})`)
  return { sha, version }
}

function installStaged({ options, staged, log }) {
  const { installDir } = swapIntoPlace({
    stagedDir: stagedDirFor(options.workDir, staged.sha),
    installDir: options.installDir
  })
  rmSync(join(options.workDir, 'staged.json'), { force: true })
  // Same record the app's own swap leaves: opening the app never reinstalls a build the user rolled back.
  writeFileSync(join(options.workDir, 'applied.txt'), staged.sha)
  // The running app only swaps a folder that is the default install dir or carries this marker.
  writeFileSync(
    join(installDir, AERO_INSTALL_MARKER_NAME),
    JSON.stringify({ installedAt: Date.now(), commit: staged.sha })
  )
  log(`installed ${staged.sha} into ${installDir}`)
  if (options.shortcutPath) {
    writeStartMenuShortcut({
      shortcutPath: options.shortcutPath,
      target: join(installDir, AERO_EXECUTABLE_NAME),
      workingDirectory: installDir
    })
    log(`shortcut ${options.shortcutPath}`)
  }
}

export async function main(argv, env = process.env) {
  const options = parseUpdateOptions(argv, env)
  if (options.help) {
    process.stdout.write(USAGE)
    return 0
  }
  if (process.platform !== 'win32') {
    process.stderr.write('Local updates are Windows-only for now.\n')
    return 2
  }
  // Child commands use a shell on Windows with fixed arguments only; node warns about that on every spawn.
  process.noDeprecation = true
  mkdirSync(options.workDir, { recursive: true })
  const release = acquireBuildLock(options.workDir)
  const logPath = join(options.workDir, 'build.log')
  const log = createLog(logPath)
  process.stdout.write(`log: ${logPath}\n`)
  try {
    setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL)
  } catch {
    // Priority is a courtesy; a build at normal priority still works.
  }
  const startedAt = Date.now()
  writeStatus(options.workDir, { state: 'building', startedAt })
  try {
    const staged = await buildStaged({ options, log, env: cleanBuildEnvironment(env) })
    if (options.install) {
      installStaged({ options, staged, log })
    }
    writeStatus(options.workDir, {
      state: 'done',
      sha: staged.sha,
      startedAt,
      finishedAt: Date.now()
    })
    return 0
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    log(`FAILED: ${message}`)
    writeStatus(options.workDir, {
      state: 'failed',
      error: message,
      startedAt,
      finishedAt: Date.now()
    })
    process.stderr.write(`${message}\n`)
    return 1
  } finally {
    release()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code
  })
}
