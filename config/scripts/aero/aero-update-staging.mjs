import {
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  closeSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'

// Repeated by AERO_BUILD_LOCK_STALE_MS in src/shared/aero/updates; a test pins them together.
export const STALE_LOCK_MS = 3 * 60 * 60 * 1000

export function stagedDirFor(workDir, sha) {
  return join(workDir, `staged-${sha}`)
}

function processAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

/** One build at a time: a lock file naming a live process, younger than the stale limit, refuses a second run. */
export function acquireBuildLock(workDir, now = Date.now()) {
  mkdirSync(workDir, { recursive: true })
  const lockPath = join(workDir, 'build.lock')
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(lockPath, 'wx')
      writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: now }))
      closeSync(fd)
      return () => rmSync(lockPath, { force: true })
    } catch (error) {
      if (error?.code !== 'EEXIST') {
        throw error
      }
      let held = null
      try {
        held = JSON.parse(readFileSync(lockPath, 'utf8'))
      } catch {
        // A torn lock file is stale.
      }
      if (held && processAlive(held.pid) && now - held.startedAt < STALE_LOCK_MS) {
        throw new Error(`Another build is running (pid ${held.pid})`)
      }
      rmSync(lockPath, { force: true })
    }
  }
  throw new Error('Could not take the build lock')
}

export function writeJsonAtomically(file, value) {
  const temp = `${file}.tmp`
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`)
  renameSync(temp, file)
}

function moveDirectory(from, to) {
  try {
    renameSync(from, to)
  } catch (error) {
    if (error?.code !== 'EXDEV') {
      throw error
    }
    cpSync(from, to, { recursive: true })
    rmSync(from, { recursive: true, force: true })
  }
}

/** Moves a validated tree to staged-<sha> through a temp name so a half-built tree is never visible, then keeps only that one staged tree. */
export function promoteToStaged({ builtDir, workDir, sha, version, now = Date.now() }) {
  const finalDir = stagedDirFor(workDir, sha)
  const tempDir = `${finalDir}.partial`
  rmSync(tempDir, { recursive: true, force: true })
  rmSync(finalDir, { recursive: true, force: true })
  moveDirectory(builtDir, tempDir)
  renameSync(tempDir, finalDir)
  writeJsonAtomically(join(workDir, 'staged.json'), { sha, version, builtAt: now })
  for (const name of readdirSync(workDir)) {
    if (name.startsWith('staged-') && name !== `staged-${sha}`) {
      rmSync(join(workDir, name), { recursive: true, force: true })
    }
  }
  return finalDir
}

export function readStaged(workDir) {
  try {
    const staged = JSON.parse(readFileSync(join(workDir, 'staged.json'), 'utf8'))
    return existsSync(stagedDirFor(workDir, staged.sha)) ? staged : null
  } catch {
    return null
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function renameWithRetry(from, to, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      renameSync(from, to)
      return
    } catch (error) {
      if (Date.now() >= deadline) {
        throw error
      }
      sleepSync(500)
    }
  }
}

/** Installs a staged tree: the old install becomes <dir>.prev, and any failure puts it back. */
export function swapIntoPlace({ stagedDir, installDir, lockTimeoutMs = 15_000 }) {
  const prevDir = `${installDir}.prev`
  mkdirSync(join(installDir, '..'), { recursive: true })
  const hadInstall = existsSync(installDir)
  if (hadInstall) {
    rmSync(prevDir, { recursive: true, force: true })
    try {
      renameWithRetry(installDir, prevDir, lockTimeoutMs)
    } catch (error) {
      throw new Error(`Cannot replace the install; close Aero Orca and retry (${error.message})`)
    }
  }
  try {
    renameSync(stagedDir, installDir)
  } catch (error) {
    if (hadInstall) {
      renameSync(prevDir, installDir)
    }
    throw error
  }
  return { installDir, prevDir: hadInstall ? prevDir : null }
}
