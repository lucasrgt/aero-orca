import type { AeroChatLoop } from '../../../shared/aero/aero-chat-loop'
import { agentSessionConversationCommandFields } from '../../../shared/agent-session/conversation-context/agent-session-conversation-command'
import { structuredAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { structuredAgentSessionMessageSendMutation } from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { structuredAgentSessionConversationFence } from '../../native-chat/agent-session-wire/host/structured-agent-session-provider-child'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { aeroLoopContextFull, aeroLoopHandoff, aeroLoopUserMessages } from './aero-loop-handoff'
import { aeroLoopBody, readAeroLoopJournal } from './aero-loop-journal'
import type { AeroLoopChatView } from './aero-loop-step'

const CALLER = { callerKey: 'trusted-local:aero-loop' }

export type AeroLoopChat = {
  /** `missing`: the chat is gone; null: the host cannot say yet. */
  read(loop: AeroChatLoop): Promise<AeroLoopChatView | 'missing' | null>
  /** `expired`: the operation id is too old to be new; it was never sent. */
  send(loop: AeroChatLoop, operationId: string): Promise<'sent' | 'expired' | 'refused'>
  /** Sends the loop's card that waits in the queue: a restart or a Stop holds it there. */
  release(loop: AeroChatLoop, operationId: string): Promise<void>
  /** Ends the loop's own message wherever it is: its card, its start or its running turn. */
  cancel(loop: AeroChatLoop, operationId: string): Promise<void>
  /** What the chat must carry into a cleared context, or null while its context has room. */
  handoff(loop: AeroChatLoop): Promise<string | null>
  /** Clears the chat in place, once per operation id; false when the chat refused. */
  clear(loop: AeroChatLoop, operationId: string): Promise<boolean>
}

type Host = StructuredAgentSessionHost

function envelope(
  host: Host,
  sessionId: string,
  method: string,
  fields: Record<string, unknown>,
  clientOperationId = newAeroLoopOperationId(Date.now())
) {
  return {
    sessionId,
    clientOperationId,
    expectedRuntimeFence: structuredAgentSessionConversationFence(host.deps.store, sessionId),
    payloadFingerprint: structuredAgentSessionPayloadFingerprint({ method, sessionId, fields })
  }
}

export function newAeroLoopOperationId(now: number): string {
  return mintAgentSessionOperationId(now)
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
      const [work, running, pending, queued] = await Promise.all([
        current.currentWork(sessionId),
        journal.reads.runningTurn({ root: true }),
        journal.reads.pendingSubmissions(),
        journal.queuedMessages.list()
      ])
      const { message, answeredBy, turns, stoppedAt } = await readAeroLoopJournal(
        journal.reads,
        loop
      )
      return {
        message,
        answeredBy,
        turns,
        stoppedAt,
        closed: store.isSessionExplicitlyClosed(sessionId),
        idle:
          !running &&
          !work?.working() &&
          !work?.hasActionablePrompt() &&
          pending.length === 0 &&
          queued.every((card) => card.messageId === operationId)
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
          body: aeroLoopBody(loop)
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
        envelope: envelope(
          current,
          sessionId,
          'agentSession.conversationCommand',
          agentSessionConversationCommandFields('clear'),
          operationId
        ),
        command: 'clear'
      })
      if (!cleared.ok) {
        console.warn('[aero] A loop could not clear its chat', cleared.refusal.code)
      }
      return cleared.ok && cleared.value.state === 'completed' && !cleared.value.error
    },
    async release({ sessionId }, operationId) {
      const current = live()
      const fields = { messageId: operationId }
      const sent = await current.queued.queuedMessageSend(CALLER, {
        envelope: envelope(current, sessionId, 'agentSession.queuedMessageSend', fields),
        ...fields
      })
      if (!sent.ok) {
        console.warn('[aero] A held loop message was refused', sent.refusal.code)
      }
    },
    async cancel(loop, operationId) {
      const current = live()
      const { sessionId } = loop
      if (current.deps.store.selectWritableRecord(sessionId).kind !== 'writable') {
        return
      }
      const fields = { messageId: operationId }
      const removed = await current.queued.queuedMessageDelete(CALLER, {
        envelope: envelope(current, sessionId, 'agentSession.queuedMessageDelete', fields),
        ...fields
      })
      if (removed.ok && removed.value.deleted) {
        return
      }
      const own = await readAeroLoopJournal(await current.journalReads(sessionId), loop)
      // The turn that runs is another message's: cancelling it would stop the user's work.
      if (own.queued) {
        throw new Error("A loop's queued message was not removed")
      }
      // Handed over and not running yet: it went to a free chat, so what is starting is its turn.
      if (!own.runningTurnId && own.message !== 'held') {
        return
      }
      const named = own.runningTurnId ? { turnId: own.runningTurnId } : {}
      const stopped = await current.mutations.cancel(CALLER, {
        envelope: envelope(current, sessionId, 'agentSession.cancel', named),
        ...named
      })
      if (!stopped.ok) {
        throw new Error(`A loop's turn was not stopped: ${stopped.refusal.code}`)
      }
    }
  }
}
