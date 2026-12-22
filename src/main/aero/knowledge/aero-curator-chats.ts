import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import type { AeroCuratorExchange } from '../../../shared/aero/aero-curator-prompt'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { pathKey } from '../autonomy/aero-claude-binding'

const MAX_WORKSPACES = 50
const EXCHANGE_ENTRIES = 40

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

/** The last message the owner sent and what the agent answered; null when that turn did not finish. */
export async function readAeroCuratorExchange(
  sessionId: string
): Promise<AeroCuratorExchange | null> {
  const page = await getStructuredAgentSessionHost()?.reads.agentReadPage(
    sessionId,
    EXCHANGE_ENTRIES
  )
  if (page?.state !== 'done') {
    return null
  }
  const messages = page.entries.flatMap((entry) => (entry.kind === 'message' ? [entry] : []))
  const asked = messages.findLastIndex((entry) => entry.role === 'user')
  const answers = messages.slice(asked + 1).filter((entry) => entry.role === 'assistant')
  return asked === -1 || answers.length === 0
    ? null
    : { user: messages[asked].text, answer: answers.map((entry) => entry.text).join('\n\n') }
}
