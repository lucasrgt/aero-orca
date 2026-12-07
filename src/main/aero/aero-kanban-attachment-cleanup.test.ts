import { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type * as KanbanStore from '../../cli/aero/aero-kanban-store'
import { createAeroKanbanTools } from '../../cli/aero/aero-kanban-tools'
import { mutateAeroKanbanAttachment } from './aero-kanban-attachment'
import { readAeroKanbanPanel } from './aero-kanban-panel'

const failing = vi.hoisted(() => ({ transact: false }))

vi.mock('../../cli/aero/aero-kanban-store', async (importOriginal) => {
  const original = await importOriginal<typeof KanbanStore>()
  return {
    ...original,
    createAeroKanbanStore: (...args: Parameters<typeof original.createAeroKanbanStore>) => {
      const store = original.createAeroKanbanStore(...args)
      return {
        ...store,
        transact: (async (options, apply) => {
          if (failing.transact) {
            throw new Error('the board keeps changing under this write')
          }
          return store.transact(options, apply)
        }) satisfies typeof store.transact
      }
    }
  }
})

it('removes the stored bytes when the board cannot take the reference', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aero-attach-cleanup-')))
  const allow = async (path: string) => path
  try {
    await createAeroKanbanTools(root).call('kanban_card_add', { board: 'work', title: 'Card' })
    const card = (await readAeroKanbanPanel(root, allow)).boards[0].cards[0].id
    const boardPath = join(root, '.aerofortress', 'kanban', 'work.toml')
    const before = await readFile(boardPath, 'utf8')
    failing.transact = true
    await expect(
      mutateAeroKanbanAttachment(
        {
          path: root,
          board: 'work',
          card,
          action: 'attach',
          name: 'a.bin',
          bytes: new Uint8Array([1, 2, 3])
        },
        allow
      )
    ).rejects.toThrow('keeps changing')
    expect(await readdir(join(root, '.aerofortress', 'kanban', 'attachments', card))).toEqual([])
    expect(await readFile(boardPath, 'utf8')).toBe(before)

    // a detach of a reference that is already gone writes nothing
    failing.transact = false
    await mutateAeroKanbanAttachment(
      { path: root, board: 'work', card, action: 'detach', attachmentPath: 'kanban/attachments/x' },
      allow
    )
    expect(await readFile(boardPath, 'utf8')).toBe(before)
  } finally {
    failing.transact = false
    await rm(root, { recursive: true, force: true })
  }
})
