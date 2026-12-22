import { readdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import {
  defaultAeroRadarSettings,
  readAeroRadarSettings,
  type AeroRadarSettings
} from '../../../shared/aero/radar/aero-radar-settings'
import {
  emptyAeroRadarTree,
  formatAeroRadarTree,
  parseAeroRadarTree,
  trimAeroRadarTree,
  type AeroRadarTree
} from '../../../shared/aero/radar/aero-radar-tree'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import {
  durableWriteTempPath,
  renameDurable,
  writeFileDurable
} from '../../filesystem/durable-file-write'
import { AERO_MAX_FILE_BYTES, readGuardedFile } from '../aero-workspace-files'
import { openAeroAutonomyDirectory } from '../autonomy/aero-autonomy-store'

const FOLDER = 'aero-autonomy'
const SETTINGS = 'radar-settings.json'
const TREE = 'radar-tree.json'
const REPORT = /^radar-report-(\d{4}-\d{2}-\d{2})\.md$/
const DAY = /^\d{4}-\d{2}-\d{2}$/
const REPORTS_SHOWN = 60
/** A day has at most 48 rounds and a few KB for each; past this the day's report takes no more. */
const MAX_REPORT_BYTES = 1024 * 1024

const write = (path: string, text: string) =>
  writeFileDurable(durableWriteTempPath(path), path, text, 0o600)

async function readText(dataDirectory: string, name: string): Promise<string | null> {
  const parent = await realpath(dataDirectory)
  const reading = await readGuardedFile(parent, join(parent, FOLDER, name))
  if (reading.status === 'missing') {
    return null
  }
  if (reading.status !== 'read' || reading.invalidUtf8) {
    throw new Error(`${name}: ${reading.status === 'read' ? 'not UTF-8 text' : reading.reason}`)
  }
  return reading.text
}

/** A missing or damaged file is the safe defaults: off. */
export async function loadAeroRadarSettings(
  dataDirectory: string
): Promise<{ settings: AeroRadarSettings; damaged: boolean }> {
  try {
    const text = await readText(dataDirectory, SETTINGS)
    return {
      settings: text === null ? defaultAeroRadarSettings() : readAeroRadarSettings(text),
      damaged: false
    }
  } catch {
    return { settings: defaultAeroRadarSettings(), damaged: true }
  }
}

/** A damaged file is moved aside first, so what it held can still be recovered by hand. */
export async function saveAeroRadarSettings(
  dataDirectory: string,
  settings: AeroRadarSettings,
  replacesDamaged: boolean
): Promise<void> {
  const { root, assertRoot } = await openAeroAutonomyDirectory(dataDirectory)
  const path = join(root, SETTINGS)
  await withFileTransactionLock(join(root, 'radar-settings'), async () => {
    await assertRoot()
    if (replacesDamaged) {
      await renameDurable(path, `${path}.damaged-${Date.now()}`).catch((error: unknown) => {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
          throw error
        }
      })
    }
    await write(path, `${JSON.stringify(settings, null, 2)}\n`)
  })
}

/** Throws when the file is damaged or unreadable: that is never an empty tree. */
export async function readAeroRadarTree(dataDirectory: string): Promise<AeroRadarTree> {
  const text = await readText(dataDirectory, TREE)
  if (text === null) {
    return emptyAeroRadarTree()
  }
  try {
    return parseAeroRadarTree(text)
  } catch (error) {
    // A schema error is long and quotes the file.
    const newer = error instanceof Error && error.message.startsWith('saved by')
    throw new Error(`${TREE}: ${newer ? error.message : 'not valid'}; the file was left as it is`)
  }
}

/** Reads, changes and writes the tree under its lock; a damaged one is left alone. */
export async function changeAeroRadarTree(
  dataDirectory: string,
  change: (tree: AeroRadarTree) => AeroRadarTree
): Promise<void> {
  const { root, assertRoot } = await openAeroAutonomyDirectory(dataDirectory)
  await withFileTransactionLock(join(root, 'radar-tree'), async () => {
    await assertRoot()
    const text = formatAeroRadarTree(
      trimAeroRadarTree(change(await readAeroRadarTree(dataDirectory)))
    )
    if (Buffer.byteLength(text) > AERO_MAX_FILE_BYTES) {
      throw new Error(`${TREE}: too large to be saved`)
    }
    await write(join(root, TREE), text)
  })
}

/** The newest days first; empty before the first round. */
export async function listAeroRadarReports(dataDirectory: string): Promise<string[]> {
  const { root } = await openAeroAutonomyDirectory(dataDirectory)
  return (await readdir(root))
    .flatMap((name) => REPORT.exec(name)?.[1] ?? [])
    .toSorted()
    .toReversed()
    .slice(0, REPORTS_SHOWN)
}

export async function readAeroRadarReport(dataDirectory: string, day: string): Promise<string> {
  if (!DAY.test(day)) {
    throw new Error('Not a report day')
  }
  const text = await readText(dataDirectory, `radar-report-${day}.md`)
  if (text === null) {
    throw new Error('This report no longer exists')
  }
  return text
}

export async function appendAeroRadarReport(
  dataDirectory: string,
  day: string,
  section: string
): Promise<void> {
  const { root, assertRoot } = await openAeroAutonomyDirectory(dataDirectory)
  const name = `radar-report-${day}.md`
  await withFileTransactionLock(join(root, 'radar-report'), async () => {
    await assertRoot()
    const text = `${(await readText(dataDirectory, name)) ?? `# Radar ${day}\n\n`}${section}`
    if (Buffer.byteLength(text) > MAX_REPORT_BYTES) {
      throw new Error(`${name}: full`)
    }
    await write(join(root, name), text)
  })
}
