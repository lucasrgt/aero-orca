import { z } from 'zod'
import { join, isAbsolute } from 'node:path'
import { resolveAeroKanbanRoot } from '../../../cli/aero/aero-kanban-root'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { slugifyAeroKanban } from '../../../shared/aero/aero-kanban-identifiers'
import { readString, readTables } from '../../../shared/aero/aero-kanban-tables'
import { isAeroTomlTable } from '../../../shared/aero/aero-toml-document-writer'
import { realpath } from 'node:fs/promises'
import { readGuardedFile } from '../aero-workspace-files'
export const AeroEvaluationIntent = z.object({
  action: z.enum(['merge', 'request_changes', 'discard']),
  comment: z.string().max(4000),
  waiveCi: z.boolean(),
  pr: z.string(),
  sha: z.string().regex(/^[a-f0-9]{40}$/)
})
export const AeroEvaluationRecord = z.object({
  id: z.uuid(),
  source: z.string(),
  board: z.string(),
  card: z.string(),
  intent: AeroEvaluationIntent,
  state: z.enum(['pending', 'refused', 'remote-settled', 'done']),
  prepared_merge: z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .optional(),
  merge_commit: z.string().optional(),
  /** Written by the automatic merge; only these are resumed without the owner. */
  automatic: z.boolean().optional()
})
export async function readAeroEvaluationRecord(dataDirectory: string, id: string) {
  z.uuid().parse(id)
  const root = await realpath(dataDirectory)
  const reading = await readGuardedFile(root, join(root, 'aero-autopilot', id, 'evaluation.json'))
  if (reading.status === 'missing') {
    return null
  }
  if (reading.status !== 'read') {
    throw new Error('The saved evaluation is unreadable; reconcile it before retrying')
  }
  return AeroEvaluationRecord.parse(JSON.parse(reading.text))
}

export async function getAeroEvaluationIntent(
  given: unknown,
  authorize: (path: string) => Promise<string>,
  dataDirectory: string
) {
  const input = z
    .strictObject({
      path: z.string().refine(isAbsolute),
      board: z.string(),
      card: z.string(),
      id: z.uuid()
    })
    .parse(given)
  const source = await authorize(await resolveAeroKanbanRoot(await authorize(input.path)))
  const doc = await createAeroKanbanStore(source).read(slugifyAeroKanban(input.board))
  const card =
    doc && readTables(doc.tree, 'card').find((card) => readString(card, 'id') === input.card)
  if (
    !card ||
    !isAeroTomlTable(card.autopilot_run) ||
    readString(card.autopilot_run, 'id') !== input.id
  ) {
    throw new Error('The delivery changed; reload the card')
  }
  const record = await readAeroEvaluationRecord(dataDirectory, input.id)
  if (!record) {
    return null
  }
  if (
    record.source !== source ||
    record.board !== slugifyAeroKanban(input.board) ||
    record.card !== input.card ||
    record.id !== input.id
  ) {
    throw new Error('The saved evaluation belongs to another card')
  }
  return { ...record.intent, state: record.state }
}
