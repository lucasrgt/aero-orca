import { describe, expect, it, vi } from 'vitest'
import { updateBot } from './bots-update'

function context(callerScope: unknown) {
  const update = vi.fn(async () => ({ id: 'b1', name: 'Ada' }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: updateBot reads only these context fields on this path.
  const ctx = {
    callerScope,
    runtime: {
      parts: {
        bots: { records: { update, list: () => [{ id: 'b1' }], workChoices: () => ({}) } },
        catalog: { listRepos: () => [] }
      }
    }
  } as unknown as Parameters<typeof updateBot>[1]
  return { ctx, update }
}

describe('bots.update fleet fields', () => {
  it.each([
    { soul: 'Be the boss.' },
    { role: 'captain' },
    { territory: 'billing' },
    { project: 'Billing' }
  ])('refuses a teammate on a shared bot setting %j, nothing saved', async (updates) => {
    const { ctx, update } = context({ kind: 'bot-share' })
    await expect(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the refusal happens before the update is read further.
      updateBot({ botId: 'b1', updates } as unknown as Parameters<typeof updateBot>[0], ctx)
    ).rejects.toThrow(/Only your owner/)
    expect(update).not.toHaveBeenCalled()
  })

  it('still lets the owner’s local CLI set them', async () => {
    const { ctx, update } = context(undefined)
    await updateBot(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the fields under test are set.
      { botId: 'b1', updates: { soul: 'Be the boss.', role: 'captain' } } as unknown as Parameters<
        typeof updateBot
      >[0],
      ctx
    )
    expect(update).toHaveBeenCalledOnce()
  })
})
