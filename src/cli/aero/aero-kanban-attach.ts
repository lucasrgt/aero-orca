// Storing a file on a card (kanban.rs `attach_file`): the bytes go under kanban/attachments/<card>, the
// reference goes on the card, and neither is left without the other.
import { randomUUID } from 'node:crypto'
import { open, stat, unlink } from 'node:fs/promises'
import { basename, extname, isAbsolute } from 'node:path'
import type { AeroDataLocation } from '../../main/aero/data-store/aero-data-location'
import { readGuardedFile } from '../../main/aero/aero-workspace-files'
import { requireAeroKanbanCard } from '../../shared/aero/aero-kanban-card-ops'
import {
  assertAeroKanbanRewriteSafe,
  normalizeAeroKanbanText,
  parseAeroKanbanDocument,
  type AeroKanbanDocument
} from '../../shared/aero/aero-kanban-document'
import { AERO_KANBAN_ATTACHMENT_MAX_BYTES } from '../../shared/aero/aero-kanban-panel'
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
const TOO_LARGE = 'an attachment is a file of at most 16 MB'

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

/** The bytes of an existing regular file, bounded whatever the file grows to while it is read. */
export async function readAeroKanbanAttachmentSource(
  source: string
): Promise<{ name: string; bytes: Uint8Array }> {
  // a UNC or device path would make Windows reach the network or a device just by opening it
  if (!isAbsolute(source) || /^[\\/]{2}/.test(source)) {
    throw new AeroKanbanError('src must be the absolute path of an existing local file')
  }
  const found = await stat(source).catch(() => undefined)
  // checked before opening, since opening a pipe would wait for its writer
  if (!found?.isFile()) {
    throw new AeroKanbanError('src is not an existing regular file')
  }
  const handle = await open(source, 'r').catch((error: NodeJS.ErrnoException) => {
    throw new AeroKanbanError(`src could not be opened (${error.code ?? 'error'})`)
  })
  try {
    const info = await handle.stat()
    if (!info.isFile()) {
      throw new AeroKanbanError('src is not a regular file')
    }
    if (info.size > AERO_KANBAN_ATTACHMENT_MAX_BYTES) {
      throw new AeroKanbanError(TOO_LARGE)
    }
    const buffer = Buffer.alloc(info.size + 1)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length)
      if (bytesRead === 0) {
        break
      }
      length += bytesRead
    }
    if (length > info.size) {
      throw new AeroKanbanError('src changed while it was being read; try again')
    }
    return { name: basename(source), bytes: buffer.subarray(0, length) }
  } finally {
    await handle.close()
  }
}
