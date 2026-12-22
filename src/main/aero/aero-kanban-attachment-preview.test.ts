import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createAeroKanbanTools } from '../../cli/aero/aero-kanban-tools'
import { mutateAeroKanbanAttachment } from './aero-kanban-attachment'
import { previewAeroKanbanAttachment } from './aero-kanban-attachment-preview'

const ALLOW = async (path: string): Promise<string> => path
let root: string
let outside: string
let card: string

async function attach(name: string, bytes: Uint8Array): Promise<string> {
  const { boards } = await mutateAeroKanbanAttachment(
    { path: root, board: 'work', card, action: 'attach', name, bytes },
    ALLOW
  )
  return boards[0].cards[0].attachments?.at(-1)?.path ?? ''
}
const preview = (attachmentPath: string) =>
  previewAeroKanbanAttachment({ path: root, board: 'work', card, attachmentPath }, ALLOW)

/** Points the card's stored attachment somewhere else, as a hostile repository's board could. */
async function rewritePath(from: string, to: string): Promise<void> {
  const file = join(root, '.aerofortress', 'kanban', 'work.toml')
  const text = await readFile(file, 'utf8')
  expect(text).toContain(`"${from}"`)
  await writeFile(file, text.replace(`"${from}"`, JSON.stringify(to)), 'utf8')
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'aero-preview-')))
  outside = await realpath(await mkdtemp(join(tmpdir(), 'aero-preview-outside-')))
  await mkdir(join(root, '.aerofortress'))
  await writeFile(join(root, 'secret.txt'), 'secret', 'utf8')
  await writeFile(join(outside, 'secret.txt'), 'secret', 'utf8')
  const board = await createAeroKanbanTools(root).call('kanban_card_add', {
    board: 'work',
    title: 'Card'
  })
  card = JSON.parse(board).card[0].id
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

it('reads only files the card lists that are really stored under kanban/attachments', async () => {
  const stored = await attach('notes.txt', Buffer.from('hello'))
  await expect(preview(stored)).resolves.toEqual({ kind: 'text', text: 'hello', truncated: false })
  await expect(preview('kanban/attachments/other/file.txt')).rejects.toThrow(/not an attachment/)
  let current = stored
  for (const hostile of [
    'kanban/attachments/../../../secret.txt',
    'kanban/attachments/..\\..\\..\\secret.txt',
    '../secret.txt',
    'kanban/work.toml',
    join(outside, 'secret.txt'),
    `${stored}:stream`
  ]) {
    await rewritePath(current, hostile)
    current = JSON.stringify(hostile).slice(1, -1)
    await expect(preview(hostile)).rejects.toThrow(/not an attachment/)
  }
  // a folder link, inside the project or out of it, is not followed
  await symlink(outside, join(root, '.aerofortress', 'kanban', 'attachments', 'link'), 'junction')
  await rewritePath(current, 'kanban/attachments/link/secret.txt')
  await expect(preview('kanban/attachments/link/secret.txt')).resolves.toEqual({
    kind: 'unsupported'
  })
  await expect(
    previewAeroKanbanAttachment(
      { path: root, board: 'work', card, attachmentPath: stored },
      async () => {
        throw new Error('Access denied')
      }
    )
  ).rejects.toThrow('Access denied')
})

it('decides what a file is from its bytes, never from its name', async () => {
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from([1, 2, 3])])
  await expect(preview(await attach('data.txt', png))).resolves.toEqual({
    kind: 'image',
    mime: 'image/png',
    bytes: new Uint8Array(png)
  })
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'
  await expect(preview(await attach('logo.svg', Buffer.from(svg)))).resolves.toEqual({
    kind: 'text',
    text: svg,
    truncated: false
  })
  await expect(preview(await attach('fake.png', Buffer.from([0, 1, 2])))).resolves.toEqual({
    kind: 'unsupported'
  })
  // cut between characters, so a long file still reads as UTF-8
  const long = await preview(await attach('long.md', Buffer.from(`a${'é'.repeat(70_000)}`)))
  expect(long).toEqual({ kind: 'text', text: `a${'é'.repeat(65_535)}`, truncated: true })
})
