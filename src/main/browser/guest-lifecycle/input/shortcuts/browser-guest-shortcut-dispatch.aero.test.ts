import { describe, expect, it } from 'vitest'
import type { KeybindingOverrides } from '#shared/keybindings/types'
import { forwardGuestShortcutInput } from './browser-guest-shortcut-dispatch'

const mod = process.platform === 'darwin'

describe('forwardGuestShortcutInput tabGroup.toggleMaximize', () => {
  it('forwards workspace and browser tab identity and ignores composing input', () => {
    const sent: unknown[][] = []
    const renderer = { send: (...args: unknown[]) => sent.push(args) }
    const ctx = {
      browserTabId: 'page-9',
      browserPage: true,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only send() is used on the resolved host WebContents.
      resolveRenderer: () => renderer as unknown as Electron.WebContents,
      resolveWorktreeId: () => 'wt-split',
      resolveWorkspaceId: () => 'browser-ws-9',
      getKeybindings: (): KeybindingOverrides => ({ 'tabGroup.toggleMaximize': ['Mod+Shift+M'] }),
      forwardBrowserPageZoom: () => {}
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only preventDefault() is invoked on the before-input-event object.
    const event = { preventDefault: () => {} } as unknown as Electron.Event
    const baseInput = {
      type: 'keyDown' as const,
      key: 'M',
      code: 'KeyM',
      meta: mod,
      control: !mod,
      alt: false,
      shift: true
    }

    expect(forwardGuestShortcutInput(ctx, event, { ...baseInput, isComposing: true })).toBe(false)
    expect(forwardGuestShortcutInput(ctx, event, baseInput)).toBe(true)
    expect(sent).toEqual([
      ['ui:toggleTabGroupMaximize', { worktreeId: 'wt-split', browserWorkspaceId: 'browser-ws-9' }]
    ])
  })
})
