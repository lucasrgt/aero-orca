import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  decideAeroAutonomyStart,
  type AeroAutonomyControl
} from '../../../shared/aero/aero-autonomy-control'
import type { AeroAutonomySnapshot } from '../../../shared/aero/aero-autonomy-panel'
import { aeroKanbanCardTextHash } from '../../../shared/aero/aero-kanban-text-hash'
import { isAeroTomlTable } from '../../../shared/aero/aero-toml-document-writer'
import { parseAeroToml } from '../../../shared/aero/aero-toml-integers'

const key = (root: string) => (process.platform === 'win32' ? root.toLowerCase() : root)

/** What the app would read for a project with this control and a healthy weekly quota. */
export function aeroSnapshotOf(
  control: AeroAutonomyControl,
  project: string,
  now: number,
  usedPct = 10
): AeroAutonomySnapshot {
  const reading = {
    known: true as const,
    usedPct,
    resetsAt: now + 3 * 86_400_000,
    weekStartsAt: now - 4 * 86_400_000,
    accountId: 'account',
    sessionExhausted: false
  }
  return {
    control,
    reading,
    grant: control.grants[key(project)] ?? 'off',
    decision: decideAeroAutonomyStart({
      control,
      reading,
      repoKey: key(project),
      policyLevel: 'merge',
      cardCap: 'pr',
      now
    })
  }
}

/** A specified card judged ready, in the first column. */
export function aeroReadyCardToml(id: string, priority: string, run = ''): string {
  const text = `title = "Task ${id}"
desc = ""
[spec]
edited = true
[[spec.acceptance]]
given = "a"
when = "b"
then = "c"
`
  const card = parseAeroToml(text)
  if (!isAeroTomlTable(card)) {
    throw new Error('The fixture card is not a table')
  }
  return `
[[card]]
id = "${id}"
title = "Task ${id}"
desc = ""
column = "backlog"
priority = "${priority}"
[card.readiness]
verdict = "ready"
risk = "low"
text_hash = "${aeroKanbanCardTextHash(card)}"
[card.spec]
edited = true
[[card.spec.acceptance]]
given = "a"
when = "b"
then = "c"
${run}`
}

export async function writeAeroBoard(root: string, cards: string): Promise<void> {
  await mkdir(join(root, '.aerofortress', 'kanban'), { recursive: true })
  await writeFile(
    join(root, '.aerofortress', 'kanban', 'autopilot.toml'),
    `name = "autopilot"
[[column]]
id = "backlog"
title = "Backlog"
[[column]]
id = "review"
title = "Review"
${cards}`
  )
}

export async function writeAeroPolicy(root: string, text: string): Promise<void> {
  await mkdir(join(root, '.aerofortress'), { recursive: true })
  await writeFile(join(root, '.aerofortress', 'autopilot.toml'), text)
}
