import { isAbsolute } from 'node:path'
import { attachAeroKanbanFile } from '../../cli/aero/aero-kanban-attach'
import { createAeroKanbanStore } from '../../cli/aero/aero-kanban-store'
import { resolveAeroKanbanRoot } from '../../cli/aero/aero-kanban-root'
import { requireAeroKanbanCard } from '../../shared/aero/aero-kanban-card-ops'
import { aeroKanbanKeyOrder } from '../../shared/aero/aero-kanban-schema'
import { aeroKanbanTimestamp, slugifyAeroKanban } from '../../shared/aero/aero-kanban-identifiers'
import { readString, readTables, setKnownKey } from '../../shared/aero/aero-kanban-tables'
import { AERO_KANBAN_ATTACHMENT_MAX_BYTES } from '../../shared/aero/aero-kanban-panel'
import { readAeroKanbanPanel } from './aero-kanban-panel'
import { resolveAeroDataLocation } from './data-store/aero-data-location'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export async function mutateAeroKanbanAttachment(
  given: unknown,
  authorize: (path: string) => Promise<string>
) {
  if (
    !isRecord(given) ||
    typeof given.path !== 'string' ||
    !isAbsolute(given.path) ||
    typeof given.board !== 'string' ||
    !given.board.trim() ||
    typeof given.card !== 'string' ||
    (given.action !== 'attach' && given.action !== 'detach')
  ) {
    throw new Error('Invalid Kanban attachment request.')
  }
  const requested = await authorize(given.path)
  const root = await authorize(await resolveAeroKanbanRoot(requested))
  const store = createAeroKanbanStore(root)
  const stem = slugifyAeroKanban(given.board)
  const cardId = given.card
  if (given.action === 'attach') {
    if (
      typeof given.name !== 'string' ||
      !given.name.trim() ||
      given.name.length > 255 ||
      !(given.bytes instanceof Uint8Array) ||
      given.bytes.byteLength > AERO_KANBAN_ATTACHMENT_MAX_BYTES ||
      (given.note !== undefined && (typeof given.note !== 'string' || given.note.length > 4000))
    ) {
      throw new Error('Attachment must have a file name and at most 16 MB of bytes.')
    }
    const note = typeof given.note === 'string' ? given.note : ''
    await attachAeroKanbanFile(
      store,
      await resolveAeroDataLocation(root),
      stem,
      cardId,
      { name: given.name, note, bytes: given.bytes },
      aeroKanbanTimestamp(new Date())
    )
    return readAeroKanbanPanel(root, authorize)
  }
  if (typeof given.attachmentPath !== 'string') {
    throw new Error('Attachment path is required.')
  }
  await store.transact({ required: [stem] }, (boards) => {
    const document = boards.get(stem)
    if (!document) {
      throw new Error('Board not found.')
    }
    const card = requireAeroKanbanCard(document, cardId)
    const attachments = readTables(card, 'attachments')
    const next = attachments.filter((item) => readString(item, 'path') !== given.attachmentPath)
    if (next.length === attachments.length) {
      // the reference is already gone (a stale view, or a detach made elsewhere): nothing to write
      return { changed: [], result: null }
    }
    setKnownKey(card, 'attachments', next, aeroKanbanKeyOrder('card'))
    setKnownKey(card, 'touched', aeroKanbanTimestamp(new Date()), aeroKanbanKeyOrder('card'))
    return { changed: [stem], result: null }
  })
  return readAeroKanbanPanel(root, authorize)
}
