import { describe, expect, it } from 'vitest'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import {
  collectAeroOnScreenTabIds,
  type AeroChatCleanupScreenState
} from './aero-chat-cleanup-on-screen'

function tab(id: string, contentType: Tab['contentType'], entityId: string): Tab {
  return {
    id,
    entityId,
    groupId: 'g1',
    worktreeId: 'w1',
    contentType,
    label: id,
    customLabel: null,
    color: null,
    sortOrder: 0,
    createdAt: 0
  }
}

function screen(overrides: Partial<AeroChatCleanupScreenState> = {}): AeroChatCleanupScreenState {
  return {
    settings: null,
    startPages: [],
    floatingWorkspacePanelOpen: false,
    activeView: 'terminal',
    activeWorktreeId: 'w1',
    activeTabId: null,
    layoutByWorktree: {},
    groupsByWorktree: { w1: [{ id: 'g1', activeTabId: 'chat-tab' }] },
    activeGroupIdByWorktree: { w1: 'g1' },
    unifiedTabsByWorktree: {
      w1: [tab('chat-tab', 'agent-session', 'session-1'), tab('term-tab', 'terminal', 'term-1')]
    },
    ...overrides
  }
}

describe('collectAeroOnScreenTabIds', () => {
  it('counts a native chat that is a group selection though activeTabId only holds terminals', () => {
    expect(collectAeroOnScreenTabIds(screen({ activeTabId: 'term-1' }))).toContain('chat-tab')
  })

  it('counts every split group selection of the active workspace', () => {
    const ids = collectAeroOnScreenTabIds(
      screen({
        groupsByWorktree: {
          w1: [
            { id: 'g1', activeTabId: 'chat-tab' },
            { id: 'g2', activeTabId: 'term-tab' }
          ]
        }
      })
    )
    expect(ids).toContain('chat-tab')
    expect(ids).toContain('term-tab')
    // A terminal group selection is a unified id; its terminal tab id counts too.
    expect(ids).toContain('term-1')
  })

  it('still counts the selected tabs while another page is open', () => {
    expect(collectAeroOnScreenTabIds(screen({ activeView: 'activity' }))).toContain('chat-tab')
  })

  it('counts nothing for another workspace', () => {
    const ids = collectAeroOnScreenTabIds(screen({ activeWorktreeId: 'w2' }))
    expect(ids.has('chat-tab')).toBe(false)
  })
})
