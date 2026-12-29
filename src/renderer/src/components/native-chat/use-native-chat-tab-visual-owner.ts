// Fork: apart from the owner context, which the bot catalog reads; this hook reads the bot catalog.
import { useMemo } from 'react'
import type { NativeChatVisualOwner } from '@/lib/agent-session/tab-identity/native-chat-visual-owner'
import { useNativeChatTabOwnerWorktreeId } from '@/lib/agent-session/tab-identity/use-native-chat-tab-owner'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import { useEmbeddedBotForTab } from '@/components/bots/embedded-bot-tab'

/** Null for a bridge chat (no target), which reads no visuals. */
export function useNativeChatTabVisualOwner(
  target: RuntimeClientTarget | null,
  sessionId: string | null,
  tabId: string
): NativeChatVisualOwner | null {
  // Until the tab's workspace is known there is no workspace to open a visual's tab in.
  const worktreeId = useNativeChatTabOwnerWorktreeId(tabId)
  const embeddedBotId = useEmbeddedBotForTab(tabId)?.id
  const environmentId = target?.kind === 'environment' ? target.environmentId : null
  const hasTarget = target !== null
  return useMemo<NativeChatVisualOwner | null>(
    () =>
      worktreeId && hasTarget && sessionId !== null
        ? {
            target:
              environmentId === null ? { kind: 'local' } : { kind: 'environment', environmentId },
            sessionId,
            tabId,
            worktreeId,
            ...(embeddedBotId ? { embeddedBotId } : {})
          }
        : null,
    [embeddedBotId, environmentId, hasTarget, sessionId, tabId, worktreeId]
  )
}
