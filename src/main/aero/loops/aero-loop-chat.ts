import type { AeroChatLoop } from '../../../shared/aero/aero-chat-loop'
import { agentSessionConversationCommandFields } from '../../../shared/agent-session/conversation-context/agent-session-conversation-command'
import { isRootAgentJournalItem } from '../../../shared/agent-session/journal/agent-session-journal-producer'
import type { AgentJournalSnapshot } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { structuredAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import {
  readAgentJournalTurn,
  readAgentJournalTurnOutcome
} from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import {
  agentSessionSendBodyFingerprint,
  structuredAgentSessionMessageSendMutation,
  structuredAgentSessionSendBody
} from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { structuredAgentSessionTurnReply } from '../../../shared/agent-session/requests/structured-agent-session-turn-reply'
import { structuredAgentSessionSendTurn } from '../../../shared/structured-agent-session-send-turn'
import { isUnsettledQueuedMessage } from '../../native-chat/agent-session-journal/queued-messages/queued-message-table'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { structuredAgentSessionConversationFence } from '../../native-chat/agent-session-wire/host/structured-agent-session-provider-child'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { aeroLoopContextFull, aeroLoopHandoff, aeroLoopUserMessages } from './aero-loop-handoff'
import type { AeroLoopChatView, AeroLoopTurn } from './aero-loop-step'
import { aeroLoopMessage } from './aero-loop-signal'

const CALLER = { callerKey: 'trusted-local:aero-loop' }

export type AeroLoopChat = {
  /** `missing`: the chat is gone; null: the host cannot say yet. */
  read(loop: AeroChatLoop): Promise<AeroLoopChatView | 'missing' | null>
  /** `expired`: the operation id is too old to be new; it was never sent. */
  send(loop: AeroChatLoop, operationId: string): Promise<'sent' | 'expired' | 'refused'>
  /** Sends the loop's card that an app restart left waiting in the queue. */
  release(loop: AeroChatLoop, operationId: string): Promise<void>
  /** What the chat must carry into a cleared context, or null while its context has room. */
  handoff(loop: AeroChatLoop): Promise<string | null>
  /** Clears the chat in place, once per operation id; false when the chat refused. */
  clear(loop: AeroChatLoop, operationId: string): Promise<boolean>
}

type Host = StructuredAgentSessionHost

const loopBody = (loop: AeroChatLoop) => structuredAgentSessionSendBody(aeroLoopMessage(loop), [])

export function newAeroLoopOperationId(now: number): string {
  return mintAgentSessionOperationId(now)
}

async function messageState(
  reads: Awaited<ReturnType<Host['journalReads']>>,
  journal: AgentJournalSnapshot,
  loop: AeroChatLoop,
  operationId: string
): Promise<AeroLoopChatView['message']> {
  const queued = await reads.queue({
    kind: 'get',
    messageId: operationId,
    facts: { reopenFloor: null }
  })
  const card = queued.kind === 'get' ? queued.card : null
  const submission =
    journal.submissions.findLast((entry) => entry.queuedMessageId === operationId) ??
    journal.submissions.find((entry) => entry.clientMessageId === operationId)
  if (card && isUnsettledQueuedMessage(card)) {
    return submission?.rejection?.kind === 'hostRestarted' ? 'kept' : 'held'
  }
  const placed = structuredAgentSessionSendTurn(journal, {
    clientMessageId: operationId,
    fingerprint: agentSessionSendBodyFingerprint(loop.sessionId, loopBody(loop))
  })
  switch (placed.kind) {
    case 'unsent':
      return submission ? 'withdrawn' : 'unsent'
    case 'pending':
      return 'held'
    case 'none':
      return submission?.dispatchState === 'rejected' ? 'withdrawn' : 'lost'
    case 'refused':
      return 'refused'
    case 'edited':
    case 'shared':
    case 'turn':
      return 'delivered'
  }
}

/** The newest root turn, once it ended. */
export function newestAeroLoopTurn(
  journal: Pick<AgentJournalSnapshot, 'items'>,
  cut: { turnItemId: string; resetsAt?: number } | null
): AeroLoopTurn | null {
  const item = journal.items.findLast(
    (entry) => isRootAgentJournalItem(entry) && readAgentJournalTurn(entry.body) !== null
  )
  const turn = item ? readAgentJournalTurn(item.body) : null
  if (!item || !turn || turn.state === 'running') {
    return null
  }
  const outcome = readAgentJournalTurnOutcome(turn)
  return {
    id: item.itemId,
    end:
      outcome === 'success' || outcome === 'failure'
        ? outcome
        : outcome === 'cancellation'
          ? 'cancelled'
          : 'cut',
    reply: structuredAgentSessionTurnReply(journal.items, item.itemId).prose,
    limit: cut?.turnItemId === item.itemId ? { resetsAt: cut.resetsAt ?? null } : null
  }
}

/** The driver's reads and sends against the live host, which owns every chat this app holds. */
export function aeroLoopChat(host: () => Host | null): AeroLoopChat {
  const live = (): Host => {
    const current = host()
    if (!current) {
      throw new Error('Chat host is unavailable')
    }
    return current
  }
  return {
    async read(loop) {
      const current = host()
      if (!current) {
        return null
      }
      const { store } = current.deps
      const { sessionId } = loop
      if (store.selectWritableRecord(sessionId).kind !== 'writable') {
        return store.readOnly || store.isSessionUnreadable(sessionId) ? null : 'missing'
      }
      const { journal } = await current.conversation(sessionId)
      const operationId = loop.phase.kind === 'turn' ? loop.phase.operationId : null
      const [work, running, pending, queued, cut] = await Promise.all([
        current.currentWork(sessionId),
        journal.reads.runningTurn({ root: true }),
        journal.reads.pendingSubmissions(),
        journal.queuedMessages.list(),
        journal.reads.usageLimitCut()
      ])
      const { snapshot } = await journal.reads.operationWindow({
        ...(operationId ? { operationIds: [operationId] } : {}),
        latestTurns: 1,
        withoutToolOutput: true
      })
      return {
        closed: store.isSessionExplicitlyClosed(sessionId),
        idle:
          !running &&
          !work?.working() &&
          !work?.hasActionablePrompt() &&
          pending.length === 0 &&
          queued.every((card) => card.messageId === operationId),
        message: operationId
          ? await messageState(journal.reads, snapshot, loop, operationId)
          : 'unsent',
        turn: newestAeroLoopTurn(snapshot, cut)
      }
    },
    async send(loop, operationId) {
      const current = live()
      const record = current.deps.store.getConversation(loop.sessionId)
      if (!record) {
        return 'refused'
      }
      const sent = await current.send(
        CALLER,
        structuredAgentSessionMessageSendMutation({
          sessionId: loop.sessionId,
          clientOperationId: operationId,
          expectedRuntimeFence: record.currentFence,
          // A message the user sent meanwhile goes first.
          delivery: 'queue-if-active',
          body: loopBody(loop)
        })
      )
      if (sent.ok) {
        return 'sent'
      }
      console.warn('[aero] A loop message was refused', sent.refusal.code)
      return sent.refusal.code === 'agent_session_operation_expired' ? 'expired' : 'refused'
    },
    async handoff(loop) {
      const current = live()
      const { sessionId } = loop
      const { reads } = (await current.conversation(sessionId)).journal
      if (!aeroLoopContextFull((await reads.optionsContext(true)).contextUsage)) {
        return null
      }
      const location = current.deps.store.getConversation(sessionId)?.location
      const { epoch } = await reads.cursor()
      const { snapshot } = await reads.operationWindow({
        observedSince: loop.createdAt,
        withoutToolOutput: true
      })
      const context = location
        ? await current.continuationContext({
            sessionId,
            workspaceId: location.workspaceId,
            expectedCursor: { epoch, sequence: 0 }
          })
        : null
      return context?.status === 'current' && context.capturedText
        ? aeroLoopHandoff(loop, {
            userMessages: aeroLoopUserMessages(snapshot.items),
            capturedText: context.capturedText,
            transcriptPath: context.transcriptPath
          })
        : null
    },
    async clear(loop, operationId) {
      const current = live()
      const { sessionId } = loop
      const cleared = await current.conversationCommand(CALLER, {
        envelope: {
          sessionId,
          clientOperationId: operationId,
          expectedRuntimeFence: structuredAgentSessionConversationFence(
            current.deps.store,
            sessionId
          ),
          payloadFingerprint: structuredAgentSessionPayloadFingerprint({
            method: 'agentSession.conversationCommand',
            sessionId,
            fields: agentSessionConversationCommandFields('clear')
          })
        },
        command: 'clear'
      })
      if (!cleared.ok) {
        console.warn('[aero] A loop could not clear its chat', cleared.refusal.code)
      }
      return cleared.ok && cleared.value.state === 'completed' && !cleared.value.error
    },
    async release(loop, operationId) {
      const current = live()
      const fields = { messageId: operationId }
      const sent = await current.queuedMessageSend(CALLER, {
        envelope: {
          sessionId: loop.sessionId,
          clientOperationId: newAeroLoopOperationId(Date.now()),
          expectedRuntimeFence: structuredAgentSessionConversationFence(
            current.deps.store,
            loop.sessionId
          ),
          payloadFingerprint: structuredAgentSessionPayloadFingerprint({
            method: 'agentSession.queuedMessageSend',
            sessionId: loop.sessionId,
            fields
          })
        },
        ...fields
      })
      if (!sent.ok) {
        console.warn('[aero] A loop message kept at restart was refused', sent.refusal.code)
      }
    }
  }
}
