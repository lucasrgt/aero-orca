import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  parseAeroPipelineProgress,
  type AeroPipelineReading
} from '../../shared/aero/aero-pipeline-progress'
import { probeDirectory, readGuardedFile } from './aero-workspace-files'
import { redactAeroStoreText, resolveAeroDataLocation } from './data-store/aero-data-location'

const EMPTY: AeroPipelineReading = { present: false, run: null, updatedAt: null, error: null }

/** The project's active pipeline run, read only: whoever drives the run writes these files. */
export async function readAeroPipeline(root: string): Promise<AeroPipelineReading> {
  const location = await resolveAeroDataLocation(root)
  if ((await probeDirectory(location.guard, location.dataDir)).status !== 'ok') {
    return EMPTY
  }
  const file = join(location.dataDir, 'pipeline.toml')
  const run = await readGuardedFile(location.guard, file)
  if (run.status === 'missing') {
    return { ...EMPTY, present: true }
  }
  const written = await lstat(file).then(
    (entry) => entry.mtimeMs,
    () => null
  )
  const failed = (reason: string): AeroPipelineReading => ({
    present: true,
    run: null,
    updatedAt: written,
    error: redactAeroStoreText(location, reason)
  })
  if (run.status === 'skipped') {
    return failed(run.reason)
  }
  const ledger = await readGuardedFile(
    location.guard,
    join(location.dataDir, 'pipeline.attest.toml')
  )
  const parsed = parseAeroPipelineProgress(run.text, ledger.status === 'read' ? ledger.text : null)
  if (!parsed.ok) {
    return failed(parsed.issues[0] ?? 'invalid file')
  }
  // A heartbeat ahead of this clock would keep a dead run fresh forever.
  const { heartbeat } = parsed.value
  const alive = heartbeat !== null && heartbeat <= Date.now() ? heartbeat : 0
  return {
    present: true,
    run: parsed.value,
    updatedAt: Math.max(written ?? 0, alive) || null,
    error: null
  }
}
