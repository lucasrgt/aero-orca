import { readdir, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { readString, readTables } from '../../../shared/aero/aero-kanban-tables'
import type { AeroReportItem } from '../../../shared/aero/intake/aero-daily-report'
import { clipAeroText } from '../../../shared/aero/intake/aero-intake-signals'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { readGuardedFile } from '../aero-workspace-files'
import { aeroAutonomyRepoKey } from '../autonomy/aero-policy-pins'

const DELIVERED = ['review', 'merged', 'discarded']
const Receipt = lazyZodSchema(() =>
  z.object({
    source: z.string(),
    board: z.string(),
    card: z.string(),
    state: z.string(),
    reason: z.string().optional(),
    finished_at: z.string().optional()
  })
)

/** The runs of a project that ended since `since`; one the owner stopped is no news. */
export async function readAeroRunNews(
  dataDirectory: string,
  root: string,
  since: number
): Promise<AeroReportItem[]> {
  const parent = await realpath(dataDirectory),
    directory = join(parent, 'aero-autopilot')
  const names = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return []
    }
    throw error
  })
  const ended: z.infer<typeof Receipt>[] = []
  for (const name of names.filter((entry) => z.uuid().safeParse(entry).success)) {
    const path = join(directory, name, 'run.json')
    const info = await stat(path).catch(() => null)
    // The receipt is last written when the run ends.
    if (!info || info.mtimeMs < since) {
      continue
    }
    const reading = await readGuardedFile(parent, path)
    if (reading.status !== 'read') {
      throw new Error('A run receipt cannot be read')
    }
    const receipt = Receipt.parse(JSON.parse(reading.text))
    if (
      aeroAutonomyRepoKey(receipt.source) === aeroAutonomyRepoKey(root) &&
      Date.parse(receipt.finished_at ?? '') >= since &&
      receipt.state !== 'stopped'
    ) {
      ended.push(receipt)
    }
  }
  const titles = await titlesOf(root, new Set(ended.map(({ board }) => board)))
  return ended.map(({ board, card, state, reason }) => {
    const title = titles.get(`${board}/${card}`) ?? card
    return DELIVERED.includes(state)
      ? { kind: 'delivered', title }
      : { kind: 'unfinished', title, detail: clipAeroText(reason || state, 120) }
  })
}

async function titlesOf(root: string, boards: ReadonlySet<string>): Promise<Map<string, string>> {
  const titles = new Map<string, string>(),
    store = createAeroKanbanStore(root)
  for (const board of boards) {
    const document = await store.read(board).catch(() => undefined)
    for (const card of document ? readTables(document.tree, 'card') : []) {
      titles.set(`${board}/${readString(card, 'id')}`, readString(card, 'title'))
    }
  }
  return titles
}
