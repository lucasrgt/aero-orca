import { describe, expect, it } from 'vitest'
import {
  matchesGuestTabGroupMaximizeShortcut,
  matchesGuestTabShortcut
} from './browser-guest-tab-shortcut'

describe('matchesGuestTabShortcut', () => {
  it('leaves composition and dead-key chords with the page', () => {
    const keybindings = { 'tab.newTerminal': ['Alt+E'] }
    expect(
      matchesGuestTabShortcut({ key: 'Dead', code: 'KeyE', alt: true }, 'darwin', keybindings, true)
    ).toBe(false)
    expect(
      matchesGuestTabShortcut(
        { key: 'e', code: 'KeyE', alt: true, isComposing: true },
        'darwin',
        keybindings,
        true
      )
    ).toBe(false)
    expect(
      matchesGuestTabShortcut(
        { key: 'e', code: 'KeyE', alt: true, isComposing: false },
        'darwin',
        keybindings,
        true
      )
    ).toBe(true)
  })

  it('excludes tabGroup.toggleMaximize from generic tab forwarding', () => {
    const keybindings = { 'tabGroup.toggleMaximize': ['Ctrl+Alt+M'] }
    expect(
      matchesGuestTabShortcut(
        { key: 'm', code: 'KeyM', control: true, alt: true },
        'win32',
        keybindings,
        true
      )
    ).toBe(false)
  })
})

describe('matchesGuestTabGroupMaximizeShortcut', () => {
  it('leaves AltGr, composition, and Option-produced text with the page', () => {
    expect(
      matchesGuestTabGroupMaximizeShortcut(
        { key: 'm', code: 'KeyM', control: true, alt: true },
        'win32',
        { 'tabGroup.toggleMaximize': ['Ctrl+Alt+M'] }
      )
    ).toBe(false)
    expect(
      matchesGuestTabGroupMaximizeShortcut({ key: 'µ', code: 'KeyM', alt: true }, 'darwin', {
        'tabGroup.toggleMaximize': ['Alt+M']
      })
    ).toBe(false)
    expect(
      matchesGuestTabGroupMaximizeShortcut(
        { key: 'M', code: 'KeyM', meta: true, shift: true, isComposing: true },
        'darwin',
        { 'tabGroup.toggleMaximize': ['Mod+Shift+M'] }
      )
    ).toBe(false)
    expect(
      matchesGuestTabGroupMaximizeShortcut(
        { key: 'M', code: 'KeyM', meta: true, shift: true },
        'darwin',
        { 'tabGroup.toggleMaximize': ['Mod+Shift+M'] }
      )
    ).toBe(true)
  })
})
