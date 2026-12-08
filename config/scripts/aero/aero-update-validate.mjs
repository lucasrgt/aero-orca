import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, sep } from 'node:path'
import { AERO_EXECUTABLE_NAME } from './aero-update-options.mjs'

const MIN_EXECUTABLE_BYTES = 1024 * 1024

/** Loads the asar reader from the checkout that built the tree, so the updater needs no dependencies of its own. */
export function loadAsarFromCheckout(checkoutDir) {
  return createRequire(join(checkoutDir, 'package.json'))('@electron/asar')
}

function normalizeEntry(entry) {
  return entry.replaceAll('\\', '/').replace(/^\/+/, '')
}

function hasRendererBundle(listing) {
  const entries = listing.map(normalizeEntry)
  return {
    html: entries.includes('out/renderer/index.html'),
    script: entries.some((entry) => /^out\/renderer\/assets\/[^/]+\.js$/.test(entry))
  }
}

function unpackedScriptProblem(resourcesDir) {
  const assets = join(resourcesDir, 'app.asar.unpacked', 'out', 'renderer', 'assets')
  if (!existsSync(assets)) {
    return null
  }
  const scripts = readdirSync(assets).filter(
    (name) => name.endsWith('.js') && statSync(join(assets, name)).size > 0
  )
  return scripts.length > 0 ? null : 'unpacked renderer assets hold no non-empty JS bundle'
}

function feedProblem(resourcesDir) {
  const feed = join(resourcesDir, 'app-update.yml')
  if (existsSync(feed) && /stablyai/i.test(readFileSync(feed, 'utf8'))) {
    return 'app-update.yml names the upstream release feed'
  }
  return null
}

// Unpacked files live on disk beside the archive; asar only reads packed ones, with platform separators.
function readPackagedFile(resourcesDir, asar, asarPath, entry) {
  const relative = normalizeEntry(entry).split('/').join(sep)
  const unpacked = join(resourcesDir, 'app.asar.unpacked', relative)
  return existsSync(unpacked) ? readFileSync(unpacked) : asar.extractFile(asarPath, relative)
}

function mainBundleCarriesCommit({ resourcesDir, asar, asarPath, listing, sha }) {
  const mainFiles = listing.map(normalizeEntry).filter(
    // The entry point or one of its shared chunks: upstream moved the startup code into out/main/chunks/.
    (entry) =>
      entry.startsWith('out/main/') &&
      entry.endsWith('.js') &&
      (!entry.slice(9).includes('/') || entry.startsWith('out/main/chunks/'))
  )
  return mainFiles.some((entry) => {
    try {
      return readPackagedFile(resourcesDir, asar, asarPath, entry).toString('latin1').includes(sha)
    } catch {
      return false
    }
  })
}

// The packaging step stamps the source commit into out/package.json for the node-mode CLI.
function stampedCommit(resourcesDir) {
  try {
    const stamp = join(resourcesDir, 'app.asar.unpacked', 'out', 'package.json')
    return JSON.parse(readFileSync(stamp, 'utf8')).commit ?? null
  } catch {
    return null
  }
}

const CLI_SMOKE_TIMEOUT_MS = 60_000

/**
 * Runs the bundled CLI launcher (resources/bin/orca.exe --version). It only works when the launcher finds
 * the app executable next to it and the CLI entry inside app.asar.unpacked, which is what terminals and agents rely on.
 */
export function runBundledCliSmoke({ cliPath, expectedVersion }) {
  if (!existsSync(cliPath)) {
    return { ok: false, detail: 'resources/bin/orca.exe is missing' }
  }
  const env = { ...process.env }
  for (const name of Object.keys(env)) {
    if (name === 'ELECTRON_RUN_AS_NODE' || name.startsWith('ORCA_')) {
      delete env[name]
    }
  }
  const result = spawnSync(cliPath, ['--version'], {
    encoding: 'utf8',
    env,
    timeout: CLI_SMOKE_TIMEOUT_MS,
    windowsHide: true
  })
  const output = (result.stdout ?? '').trim()
  if (result.status !== 0 || output.length === 0) {
    const reason = (result.stderr ?? '').trim() || result.error?.message || `exit ${result.status}`
    return { ok: false, detail: `resources/bin/orca.exe --version failed: ${reason}` }
  }
  if (expectedVersion && output !== expectedVersion) {
    return {
      ok: false,
      detail: `resources/bin/orca.exe --version printed ${output}, expected ${expectedVersion}`
    }
  }
  return { ok: true, detail: output }
}

/** Fails closed: any unreadable or missing piece is a problem and the tree is never staged. */
export function validateUnpackedBuild({
  dir,
  expectedSha,
  asar,
  expectedVersion,
  cliSmoke = runBundledCliSmoke
}) {
  const problems = []
  const exe = join(dir, AERO_EXECUTABLE_NAME)
  if (!existsSync(exe) || statSync(exe).size < MIN_EXECUTABLE_BYTES) {
    problems.push(`${AERO_EXECUTABLE_NAME} is missing or too small`)
  }
  const resourcesDir = join(dir, 'resources')
  const asarPath = join(resourcesDir, 'app.asar')
  const feed = feedProblem(resourcesDir)
  if (feed) {
    problems.push(feed)
  }
  if (!existsSync(asarPath)) {
    problems.push('resources/app.asar is missing')
    return { ok: false, problems }
  }
  let listing = []
  try {
    listing = asar.listPackage(asarPath, { isPack: false })
  } catch (error) {
    problems.push(
      `app.asar cannot be read: ${error instanceof Error ? error.message : String(error)}`
    )
    return { ok: false, problems }
  }
  const renderer = hasRendererBundle(listing)
  if (!renderer.html) {
    problems.push('app.asar lists no out/renderer/index.html')
  }
  if (!renderer.script) {
    problems.push('app.asar lists no JS bundle under out/renderer/assets')
  }
  const unpacked = unpackedScriptProblem(resourcesDir)
  if (unpacked) {
    problems.push(unpacked)
  }
  if (stampedCommit(resourcesDir) !== expectedSha) {
    problems.push(`out/package.json does not carry build commit ${expectedSha}`)
  }
  if (!mainBundleCarriesCommit({ resourcesDir, asar, asarPath, listing, sha: expectedSha })) {
    problems.push(`the main bundle does not carry build commit ${expectedSha}`)
  }
  const cli = cliSmoke({ cliPath: join(resourcesDir, 'bin', 'orca.exe'), expectedVersion })
  if (!cli.ok) {
    problems.push(cli.detail)
  }
  return { ok: problems.length === 0, problems }
}
