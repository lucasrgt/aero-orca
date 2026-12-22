// Storing a file on a card (kanban.rs `attach_file`): the bytes go under kanban/attachments/<card>, the
// reference goes on the card, and neither is left without the other.
import { randomUUID } from 'node:crypto'
import { unlink } from 'node:fs/promises'
import { extname } from 'node:path'
import type { AeroDataLocation } from '../../main/aero/data-store/aero-data-location'
import { readGuardedFile } from '../../main/aero/aero-workspace-files'
import { requireAeroKanbanCard } from '../../shared/aero/aero-kanban-card-ops'
import {
  assertAeroKanbanRewriteSafe,
  normalizeAeroKanbanText,
  parseAeroKanbanDocument,
  type AeroKanbanDocument
} from '../../shared/aero/aero-kanban-document'
import { aeroKanbanKeyOrder } from '../../shared/aero/aero-kanban-schema'
import { AeroKanbanError, readTables, setKnownKey } from '../../shared/aero/aero-kanban-tables'
import { writeAeroGuardedFile } from './aero-item-file-writer'
import type { AeroKanbanStore } from './aero-kanban-store'

const IMAGES = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg']
const DOCUMENTS = [
  '.md',
  '.txt',
  '.csv',
  '.json',
  '.doc',
  '.docx',
  '.rtf',
  '.xls',
  '.xlsx',
  '.html'
]

function attachmentKind(extension: string): string {
  if (IMAGES.includes(extension)) {
    return 'image'
  }
  if (extension === '.pdf') {
    return 'pdf'
  }
  return DOCUMENTS.includes(extension) ? 'doc' : 'other'
}

export type AeroKanbanAttachment = { name: string; note: string; bytes: Uint8Array }

/** Refuses, before any byte is stored, a card that is not there or a board that may not be rewritten. */
export async function assertAeroKanbanAttachable(
  store: AeroKanbanStore,
  location: AeroDataLocation,
  stem: string,
  cardId: string
): Promise<void> {
  const document = await store.read(stem)
  if (!document) {
    throw new AeroKanbanError('board or card not found')
  }
  requireAeroKanbanCard(document, cardId)
  const read = await readGuardedFile(location.guard, await store.boardPath(stem))
  if (read.status !== 'read') {
    throw new AeroKanbanError('Board cannot be safely rewritten.')
  }
  const raw = normalizeAeroKanbanText(read.text, stem)
  assertAeroKanbanRewriteSafe(raw, parseAeroKanbanDocument(raw, stem))
}

export async function attachAeroKanbanFile(
  store: AeroKanbanStore,
  location: AeroDataLocation,
  stem: string,
  cardId: string,
  file: AeroKanbanAttachment,
  stamp: string
): Promise<AeroKanbanDocument> {
  await assertAeroKanbanAttachable(store, location, stem, cardId)
  const extension = extname(file.name).toLowerCase()
  const fileName = `${randomUUID()}${/^\.[a-z0-9]{1,8}$/.test(extension) ? extension : '.bin'}`
  const written = await writeAeroGuardedFile(
    location.guard,
    location.base,
    ['kanban', 'attachments', cardId],
    fileName,
    file.bytes,
    'create'
  )
  try {
    const { result } = await store.transact({ required: [stem] }, (boards) => {
      const document = boards.get(stem)
      if (!document) {
        throw new AeroKanbanError('board or card not found')
      }
      const card = requireAeroKanbanCard(document, cardId)
      const attachment = {
        name: file.name,
        path: `kanban/attachments/${cardId}/${fileName}`,
        kind: attachmentKind(extension),
        note: file.note
      }
      const order = aeroKanbanKeyOrder('card')
      setKnownKey(card, 'attachments', [...readTables(card, 'attachments'), attachment], order)
      setKnownKey(card, 'touched', stamp, order)
      return { changed: [stem], result: document }
    })
    return result
  } catch (error) {
    // the bytes were stored under a fresh unique name no card points to yet, so they can go
    await unlink(written).catch(() => {})
    throw error
  }
}
