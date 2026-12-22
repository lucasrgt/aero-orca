// What the card dossier shows of an attachment. The board is repository content, so its paths are not
// trusted: only a file this card lists, stored under kanban/attachments, is read, and what it is comes
// from its bytes.
import { isUtf8 } from 'node:buffer'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { createAeroKanbanStore } from '../../cli/aero/aero-kanban-store'
import { resolveAeroKanbanRoot } from '../../cli/aero/aero-kanban-root'
import { requireAeroKanbanCard } from '../../shared/aero/aero-kanban-card-ops'
import { slugifyAeroKanban } from '../../shared/aero/aero-kanban-identifiers'
import {
  AERO_KANBAN_ATTACHMENT_MAX_BYTES,
  type AeroKanbanAttachmentPreview
} from '../../shared/aero/aero-kanban-panel'
import { readString, readTables } from '../../shared/aero/aero-kanban-tables'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { resolveAeroDataLocation } from './data-store/aero-data-location'
import { probeDirectory, readGuardedBytes } from './aero-workspace-files'

const PREVIEW_TEXT_BYTES = 128 * 1024
const Request = lazyZodSchema(() =>
  z.strictObject({
    path: z.string().max(4096).refine(isAbsolute),
    board: z.string().min(1).max(512),
    card: z.string().min(1).max(512),
    attachmentPath: z.string().min(1).max(4096)
  })
)

/** The raster formats Chromium decodes. SVG is markup, so it is shown as text and never rendered. */
function imageType(bytes: Buffer): string | undefined {
  const ascii = (start: number, end: number) => bytes.toString('latin1', start, end)
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') {
    return 'image/png'
  }
  if (ascii(0, 3) === '\xff\xd8\xff') {
    return 'image/jpeg'
  }
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') {
    return 'image/gif'
  }
  return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP' ? 'image/webp' : undefined
}

/** The first bytes as text, cut at a whole character; undefined for anything that is not UTF-8 text. */
function textOf(bytes: Buffer): { text: string; truncated: boolean } | undefined {
  let end = Math.min(bytes.length, PREVIEW_TEXT_BYTES)
  while (end < bytes.length && end > 0 && (bytes[end] & 0xc0) === 0x80) {
    end--
  }
  const head = bytes.subarray(0, end)
  return isUtf8(head) && !head.includes(0)
    ? { text: head.toString('utf8'), truncated: end < bytes.length }
    : undefined
}

export async function previewAeroKanbanAttachment(
  given: unknown,
  authorize: (path: string) => Promise<string>
): Promise<AeroKanbanAttachmentPreview> {
  const input = Request.parse(given)
  const root = await authorize(await resolveAeroKanbanRoot(await authorize(input.path)))
  const document = await createAeroKanbanStore(root).read(slugifyAeroKanban(input.board))
  if (!document) {
    throw new Error('Board not found.')
  }
  const listed = readTables(requireAeroKanbanCard(document, input.card), 'attachments').some(
    (item) => readString(item, 'path') === input.attachmentPath
  )
  const [kanban, folder, ...rest] = input.attachmentPath.split('/')
  if (
    !listed ||
    kanban !== 'kanban' ||
    folder !== 'attachments' ||
    rest.length === 0 ||
    // ':' would name an NTFS stream or a drive
    rest.some((part) => part === '' || part === '.' || part === '..' || /[\\:]/.test(part))
  ) {
    throw new Error('That file is not an attachment of this card.')
  }
  const { guard, dataDir } = await resolveAeroDataLocation(root)
  const attachments = join(dataDir, 'kanban', 'attachments')
  const probed = await probeDirectory(guard, attachments)
  if (probed.status !== 'ok') {
    return { kind: 'missing' }
  }
  const read = await readGuardedBytes(
    attachments,
    join(attachments, ...rest),
    AERO_KANBAN_ATTACHMENT_MAX_BYTES
  )
  if (read.status !== 'read') {
    return { kind: read.status === 'missing' ? 'missing' : 'unsupported' }
  }
  const mime = imageType(read.bytes)
  if (mime !== undefined) {
    // a copy: a small Buffer shares its memory with unrelated ones, and IPC sends all of it
    return { kind: 'image', mime, bytes: new Uint8Array(read.bytes) }
  }
  const text = textOf(read.bytes)
  return text ? { kind: 'text', ...text } : { kind: 'unsupported' }
}
