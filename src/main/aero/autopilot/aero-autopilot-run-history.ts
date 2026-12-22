import { readdir, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { readGuardedFile } from '../aero-workspace-files'
import { aeroAutonomyRepoKey } from '../autonomy/aero-autonomy-store'

const Receipt = lazyZodSchema(() => z.object({ source: z.string(), started_at: z.string() }))

/** Runs of a project started since `since`, whoever started them and however they ended. */
export async function countAeroAutopilotRuns(
  dataDirectory: string,
  source: string,
  since: number
): Promise<number> {
  const parent = await realpath(dataDirectory),
    root = join(parent, 'aero-autopilot')
  const names = await readdir(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return []
    }
    throw error
  })
  let count = 0
  for (const name of names.filter((entry) => z.uuid().safeParse(entry).success)) {
    const path = join(root, name, 'run.json')
    const info = await stat(path).catch(() => null)
    // The receipt is written again when a run ends, so an older file is a run of an earlier day.
    if (!info || info.mtimeMs < since) {
      continue
    }
    const reading = await readGuardedFile(parent, path)
    if (reading.status !== 'read') {
      throw new Error('A run receipt cannot be read')
    }
    const receipt = Receipt.parse(JSON.parse(reading.text))
    if (
      aeroAutonomyRepoKey(receipt.source) === aeroAutonomyRepoKey(source) &&
      Date.parse(receipt.started_at) >= since
    ) {
      count++
    }
  }
  return count
}
