import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { agentChatEntryOf } from '../../../shared/agent-conversations/agent-chat-entries'
import { AGENT_SESSION_HISTORY_MAX_LIMIT } from '../../../shared/agent-session/agent-session-wire'
import { isAgentSessionContextClear } from '../../../shared/agent-session/conversation-context/agent-session-context-clear'
import type { AgentJournalCursor } from '../../../shared/agent-session/journal/agent-session-journal-identity'
import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import type { AeroCuratorExchange } from '../../../shared/aero/aero-curator-prompt'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { pathKey } from '../autonomy/aero-claude-binding'

const MAX_WORKSPACES = 50
const MAX_HISTORY_PAGES = 25

const working = new Set<string>()
/** The chat whose turn ended last in each workspace folder, for a look the owner asks for. */
const latest = new Map<string, string>()
let onTurnEnd: ((path: string, sessionId: string) => Promise<void>) | undefined

export function configureAeroCuratorChats(
  listener: (path: string, sessionId: string) => Promise<void>
): void {
  onTurnEnd = listener
}

export function latestAeroCuratorChat(path: string): string | undefined {
  return latest.get(pathKey(path))
}

/** Called on every chat status change; acts only when a local chat of the owner ends a turn. */
export function observeAeroCuratorChat(
  summary: { sessionId: string; status: string | null },
  options: { replay: boolean } | undefined,
  isWorkerChat: (record: AgentSessionRecord) => boolean
): void {
  if (summary.status === 'working') {
    working.add(summary.sessionId)
    return
  }
  // Waiting for an answer is still the same turn.
  if (summary.status === 'attention' || !working.delete(summary.sessionId) || options?.replay) {
    return
  }
  if (summary.status === 'idle') {
    void turnEnded(summary.sessionId, isWorkerChat).catch((error: unknown) => {
      console.warn('[aero-curator] could not look at a finished turn', error)
    })
  }
}

async function turnEnded(
  sessionId: string,
  isWorkerChat: (record: AgentSessionRecord) => boolean
): Promise<void> {
  const host = getStructuredAgentSessionHost()
  const record = host?.deps.store.getRecord(sessionId)
  if (
    !host ||
    !record ||
    !onTurnEnd ||
    record.location.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
    record.location.wslDistro !== null ||
    isWorkerChat(record)
  ) {
    return
  }
  const path = await host.deps.resolveWorkspacePath?.(record.location.workspaceId)
  if (!path) {
    return
  }
  const key = pathKey(path)
  latest.delete(key)
  latest.set(key, sessionId)
  if (latest.size > MAX_WORKSPACES) {
    for (const [oldest] of latest) {
      latest.delete(oldest)
      break
    }
  }
  await onTurnEnd(path, sessionId)
}

/** The newest message the owner sent since the last `/clear`, however many tool calls ago. */
async function lastUserText(sessionId: string): Promise<string | null> {
  const host = getStructuredAgentSessionHost()
  let before: AgentJournalCursor | undefined
  for (let read = 0; host && read < MAX_HISTORY_PAGES; read += 1) {
    const { ok, page } = await host.history(
      before
        ? { sessionId, direction: 'before', cursor: before, limit: AGENT_SESSION_HISTORY_MAX_LIMIT }
        : { sessionId, direction: 'tail', limit: AGENT_SESSION_HISTORY_MAX_LIMIT },
      'own-agent'
    )
    // A reset answers with the tail again, so what it holds is not older than what was read.
    if (before && !ok) {
      return null
    }
    for (const item of page.items.toReversed()) {
      if (isAgentSessionContextClear(item.body)) {
        return null
      }
      const entry = agentChatEntryOf(item, () => false)
      if (entry?.kind === 'message' && entry.role === 'user') {
        // A message the history cut may end in half a secret, which nothing here would recognise.
        return item.shortened ? null : entry.text
      }
    }
    if (!page.hasOlder) {
      return null
    }
    before = page.window.nextCursor
  }
  return null
}

/** The last message the owner sent and the agent's final reply; null when that turn did not finish. */
export async function readAeroCuratorExchange(
  sessionId: string
): Promise<AeroCuratorExchange | null> {
  const page = await getStructuredAgentSessionHost()?.reads.agentReadPage(sessionId, 1)
  const reply = page?.entries.at(-1)
  if (page?.state !== 'done' || reply?.kind !== 'message' || reply.shortened) {
    return null
  }
  const user = await lastUserText(sessionId)
  return user === null ? null : { user, answer: reply.text }
}
