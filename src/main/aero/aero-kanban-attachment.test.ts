import { mkdir, mkdtemp, readFile, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createAeroKanbanTools } from '../../cli/aero/aero-kanban-tools'
import { mutateAeroKanbanAttachment } from './aero-kanban-attachment'
import { readAeroKanbanPanel } from './aero-kanban-panel'

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aero-binary-')))
  await createAeroKanbanTools(root).call('kanban_card_add', {
    board: 'binary',
    title: 'Binary bytes'
  })
  const authorize = async (path: string) => {
    if (path !== root) {
      throw new Error('Denied')
    }
    return path
  }
  const snapshot = await readAeroKanbanPanel(root, authorize)
  return { root, authorize, card: snapshot.boards[0].cards[0].id }
}

it('preserves every byte, never overwrites a same-name upload and keeps detached data', async () => {
  const { root, authorize, card } = await fixture()
  try {
    const bytes = new Uint8Array([0, 255, 128, 13, 10, 0, 254])
    const request = {
      path: root,
      board: 'binary',
      card,
      action: 'attach',
      name: 'payload.bin',
      bytes
    }
    const first = await mutateAeroKanbanAttachment(request, authorize)
    const stored = first.boards[0].cards[0].attachments?.[0]
    if (!stored) {
      throw new Error('Missing attachment')
    }
    expect(stored.path).toMatch(new RegExp(`^kanban/attachments/${card}/[^/]+$`))
    expect(await readFile(join(root, '.aerofortress', stored.path))).toEqual(Buffer.from(bytes))
    await expect(
      mutateAeroKanbanAttachment(
        { ...request, bytes: new Uint8Array(16 * 1024 * 1024 + 1) },
        authorize
      )
    ).rejects.toThrow('at most 16 MB')
    const second = await mutateAeroKanbanAttachment(
      { ...request, bytes: new Uint8Array([99]) },
      authorize
    )
    const copies = second.boards[0].cards[0].attachments ?? []
    expect(copies).toHaveLength(2)
    expect(copies[0].path).not.toBe(copies[1].path)
    await mutateAeroKanbanAttachment(
      { path: root, board: 'binary', card, action: 'detach', attachmentPath: stored.path },
      authorize
    )
    expect(await readFile(join(root, '.aerofortress', stored.path))).toEqual(Buffer.from(bytes))
    await expect(
      mutateAeroKanbanAttachment(request, async () => {
        throw new Error('Denied')
      })
    ).rejects.toThrow('Denied')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('refuses an attachment destination redirected outside the project', async () => {
  const { root, authorize, card } = await fixture()
  const outside = await realpath(await mkdtemp(join(tmpdir(), 'aero-outside-')))
  try {
    await mkdir(join(outside, 'untouched'))
    await symlink(
      outside,
      join(root, '.aerofortress', 'kanban', 'attachments'),
      process.platform === 'win32' ? 'junction' : 'dir'
    )
    await expect(
      mutateAeroKanbanAttachment(
        {
          path: root,
          board: 'binary',
          card,
          action: 'attach',
          name: 'x.bin',
          bytes: new Uint8Array([255])
        },
        authorize
      )
    ).rejects.toThrow()
    const snapshot = await readAeroKanbanPanel(root, authorize)
    expect(snapshot.boards[0].cards[0].attachments).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})
