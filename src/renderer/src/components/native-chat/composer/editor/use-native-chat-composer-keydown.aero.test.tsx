// @vitest-environment happy-dom

import React from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { isMacPlatform } from '@/lib/keyboard/native-chat-shortcut'
import { useAppStore } from '@/store'
import { makeTabGroup } from '@/store/slices/tabs/tab-group.test-fixture'
import { useNativeChatComposerKeyDown } from './use-native-chat-composer-keydown'

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

const noop = (): void => {}

function Composer({ steerHead }: { steerHead: () => boolean }): React.JSX.Element {
  const onKeyDown = useNativeChatComposerKeyDown({
    autocomplete: { mode: 'none' },
    mentionFiles: { files: [], loading: false, failed: false },
    completeMention: noop,
    activeSuggestion: 0,
    draft: '',
    isComposing: () => false,
    completePickerItem: noop,
    dispatchPickerCommand: noop,
    dismissPicker: noop,
    interrupt: noop,
    send: noop,
    steerHead,
    setActiveSuggestion: noop,
    setDraft: noop,
    setCaret: noop
  })
  return (
    <div data-native-chat-root="">
      <textarea data-native-chat-prompt-editor="true" aria-label="Message" onKeyDown={onKeyDown} />
    </div>
  )
}

it('routes Mod+Shift+Enter to tabGroup.toggleMaximize when steerHead does not consume it', () => {
  const WT = 'wt-composer-maximize'
  useAppStore.setState({
    activeWorktreeId: WT,
    keybindings: { 'tabGroup.toggleMaximize': ['Mod+Shift+Enter'] },
    groupsByWorktree: {
      [WT]: [
        makeTabGroup({ id: 'left', worktreeId: WT }),
        makeTabGroup({ id: 'right', worktreeId: WT })
      ]
    },
    layoutByWorktree: {
      [WT]: {
        type: 'split',
        direction: 'horizontal',
        first: { type: 'leaf', groupId: 'left' },
        second: { type: 'leaf', groupId: 'right' }
      }
    },
    activeGroupIdByWorktree: { [WT]: 'left' }
  })
  let canSteer = true
  const steerHead = vi.fn(() => canSteer)
  render(<Composer steerHead={steerHead} />)
  const composer = screen.getByRole('textbox', { name: 'Message' })
  const pressZoom = () =>
    act(() => {
      composer.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          shiftKey: true,
          bubbles: true,
          cancelable: true,
          ...(isMacPlatform() ? { metaKey: true } : { ctrlKey: true })
        })
      )
    })

  // Queued card steering keeps priority over maximize.
  pressZoom()
  expect(steerHead).toHaveBeenCalledTimes(1)
  expect(useAppStore.getState().maximizedGroupIdByWorktree[WT]).toBeUndefined()

  canSteer = false
  pressZoom()
  expect(useAppStore.getState().maximizedGroupIdByWorktree[WT]).toBe('left')
  pressZoom()
  expect(useAppStore.getState().maximizedGroupIdByWorktree[WT]).toBeUndefined()
})
