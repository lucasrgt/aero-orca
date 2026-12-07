import { randomUUID } from 'node:crypto'
import { unlink } from 'node:fs/promises'
import { extname, isAbsolute } from 'node:path'
import { createAeroKanbanStore } from '../../cli/aero/aero-kanban-store'
import { resolveAeroKanbanRoot } from '../../cli/aero/aero-kanban-root'
import { writeAeroGuardedFile } from '../../cli/aero/aero-item-file-writer'
import { requireAeroKanbanCard } from '../../shared/aero/aero-kanban-card-ops'
import {
  assertAeroKanbanRewriteSafe,
  normalizeAeroKanbanText,
  parseAeroKanbanDocument
} from '../../shared/aero/aero-kanban-document'
import { aeroKanbanKeyOrder } from '../../shared/aero/aero-kanban-schema'
import { aeroKanbanTimestamp, slugifyAeroKanban } from '../../shared/aero/aero-kanban-identifiers'
import { readString, readTables, setKnownKey } from '../../shared/aero/aero-kanban-tables'
import { AERO_KANBAN_ATTACHMENT_MAX_BYTES } from '../../shared/aero/aero-kanban-panel'
import { readAeroKanbanPanel } from './aero-kanban-panel'
import { resolveAeroDataLocation } from './data-store/aero-data-location'
import { readGuardedFile } from './aero-workspace-files'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function attachmentKind(extension: string): string {
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg'].includes(extension)) {
    return 'image'
  }
  if (extension === '.pdf') {
    return 'pdf'
  }
  return [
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
  ].includes(extension)
    ? 'doc'
    : 'other'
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
  const location = await resolveAeroDataLocation(root)
  const stem = slugifyAeroKanban(given.board)
  const cardId = given.card
  const document = await store.read(stem)
  if (!document) {
    throw new Error('Board not found.')
  }
  requireAeroKanbanCard(document, cardId)
  const read = await readGuardedFile(location.guard, await store.boardPath(stem))
  if (read.status !== 'read') {
    throw new Error('Board cannot be safely rewritten.')
  }
  const raw = normalizeAeroKanbanText(read.text, stem)
  assertAeroKanbanRewriteSafe(raw, parseAeroKanbanDocument(raw, stem))
  let attachment: { name: string; path: string; kind: string; note: string } | undefined
  let written: string | undefined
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
    const extension = extname(given.name).toLowerCase()
    const fileName = `${randomUUID()}${/^\.[a-z0-9]{1,8}$/.test(extension) ? extension : '.bin'}`
    written = await writeAeroGuardedFile(
      location.guard,
      location.base,
      ['kanban', 'attachments', cardId],
      fileName,
      given.bytes,
      'create'
    )
    attachment = {
      name: given.name,
      path: `kanban/attachments/${cardId}/${fileName}`,
      kind: attachmentKind(extension),
      note: typeof given.note === 'string' ? given.note : ''
    }
  } else if (typeof given.attachmentPath !== 'string') {
    throw new Error('Attachment path is required.')
  }
  try {
    await store.transact({ required: [stem] }, (boards) => {
      const current = boards.get(stem)
      if (!current) {
        throw new Error('Board not found.')
      }
      const card = requireAeroKanbanCard(current, cardId)
      const attachments = readTables(card, 'attachments')
      const next = attachment
        ? [...attachments, attachment]
        : attachments.filter((item) => readString(item, 'path') !== given.attachmentPath)
      if (next.length === attachments.length && !attachment) {
        // the reference is already gone (a stale view, or a detach made elsewhere): nothing to write
        return { changed: [], result: null }
      }
      setKnownKey(card, 'attachments', next, aeroKanbanKeyOrder('card'))
      setKnownKey(card, 'touched', aeroKanbanTimestamp(new Date()), aeroKanbanKeyOrder('card'))
      return { changed: [stem], result: null }
    })
  } catch (error) {
    // the bytes were stored under a fresh unique name no card points to yet, so they can go
    if (written !== undefined) {
      await unlink(written).catch(() => {})
    }
    throw error
  }
  return readAeroKanbanPanel(root, authorize)
}
