import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import {
  importAeroRadarFindings,
  parseAeroFortressRadar,
  planAeroRadarImport
} from '../../../shared/aero/radar/aero-radar-import'
import type { AeroRadarImportPlan } from '../../../shared/aero/radar/aero-radar-panel'
import type { AeroRadarFinding } from '../../../shared/aero/radar/aero-radar-tree'
import { readGuardedFile } from '../aero-workspace-files'
import type { AeroRadarChange } from './aero-radar-round'
import { readAeroRadarTree } from './aero-radar-store'

/** Null when AeroFortress has no Radar on this computer. */
async function readAeroFortressTree(constellation: string): Promise<string | null> {
  const root = await realpath(constellation).catch(() => null)
  const reading = root ? await readGuardedFile(root, join(root, 'radar', 'tree.json')) : null
  if (!reading || reading.status === 'missing') {
    return null
  }
  if (reading.status !== 'read' || reading.invalidUtf8) {
    const why = reading.status === 'read' ? 'is not UTF-8 text' : reading.reason
    throw new Error(`AeroFortress's Radar file ${why}`)
  }
  return reading.text
}

/** Reads AeroFortress's findings, shows them, and adds exactly what was shown. */
export class AeroRadarImport {
  private shown: { id: string; findings: AeroRadarFinding[] } | null = null

  constructor(
    private readonly dataDirectory: string,
    private readonly constellation: string
  ) {}

  async preview(): Promise<AeroRadarImportPlan | null> {
    this.shown = null
    const tree = await readAeroRadarTree(this.dataDirectory)
    const raw = await readAeroFortressTree(this.constellation)
    if (raw === null) {
      return null
    }
    const { findings, invalid } = parseAeroFortressRadar(raw)
    const { add, known, noRoom } = planAeroRadarImport(tree, findings)
    const id = randomUUID()
    this.shown = { id, findings: add }
    return {
      id,
      add: add.map(({ id, title, lens, depth, decision, pilot }) => ({
        id,
        title,
        lens,
        depth,
        decision,
        pilot: pilot !== null
      })),
      known,
      invalid,
      noRoom
    }
  }

  /** The tree may have changed since, so it is compared again; answers how many were added. */
  async apply(plan: string, change: AeroRadarChange): Promise<number> {
    if (this.shown?.id !== plan) {
      throw new Error('This list is out of date. Read the findings again')
    }
    const { findings } = this.shown
    let added = 0
    await change((tree) => {
      const next = importAeroRadarFindings(tree, findings)
      added = next.findings.length - tree.findings.length
      return next
    })
    this.shown = null
    return added
  }
}
