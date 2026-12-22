import type { AeroChatLoop } from '../../../shared/aero/aero-chat-loop'
import { isRootAgentJournalItem } from '../../../shared/agent-session/journal/agent-session-journal-producer'
import type { AgentJournalSnapshot } from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  readAgentJournalTurn,
  readAgentJournalTurnOutcome
} from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import {
  agentSessionSendBodyFingerprint,
  structuredAgentSessionSendBody
} from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { structuredAgentSessionTurnReply } from '../../../shared/agent-session/requests/structured-agent-session-turn-reply'
import { isStructuredAgentSessionCommandTurnId } from '../../../shared/agent-session/view/structured-agent-session-command-turn-identity'
import { findInNativeChatTurn } from '../../../shared/native-chat/transcript/continuation/native-chat-orca-stop-cut'
import { nativeChatUsageLimitOfRow } from '../../../shared/native-chat/transcript/continuation/native-chat-usage-limit-cut'
import { structuredAgentSessionSendTurn } from '../../../shared/structured-agent-session-send-turn'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { stopIsAPersons } from '../../native-chat/agent-session-journal/context-epochs/journal-stop-turn-end'
import { isUnsettledQueuedMessage } from '../../native-chat/agent-session-journal/queued-messages/queued-message-table'
import type { AeroLoopChatView, AeroLoopTurn } from './aero-loop-step'
import { aeroLoopMessage } from './aero-loop-signal'

type Reads = Awaited<ReturnType<StructuredAgentSessionHost['journalReads']>>

export type AeroLoopJournalView = Pick<
  AeroLoopChatView,
  'message' | 'answeredBy' | 'turns' | 'stoppedAt'
> & {
  /** The loop's message still waits in the queue, so no turn is its own yet. */
  queued: boolean
  /** The loop's own turn while it runs. */
  runningTurnId: string | null
}

export const aeroLoopBody = (loop: AeroChatLoop) =>
  structuredAgentSessionSendBody(aeroLoopMessage(loop), [])

/** The root turns that ended after the one the loop judged last, oldest first. */
export function aeroLoopTurnsSince(
  { items }: Pick<AgentJournalSnapshot, 'items'>,
  loop: Pick<AeroChatLoop, 'seenTurn' | 'createdAt'>,
  /** When the user last pressed Stop. */
  stoppedAt: number | null
): AeroLoopTurn[] {
  const all = items.flatMap((item) => {
    const turn = isRootAgentJournalItem(item) ? readAgentJournalTurn(item.body) : null
    return turn ? [{ id: item.itemId, turn, openedAt: item.observedAt }] : []
  })
  const ended = all.filter(({ turn }) => turn.state !== 'running')
  const seen = ended.findIndex(({ id }) => id === loop.seenTurn)
  const since =
    loop.seenTurn === null || seen !== -1
      ? ended.slice(seen + 1)
      : // A rewind took the judged turn away: only the newest can say anything about this loop.
        ended.slice(-1).filter(({ turn }) => (turn.startedAt ?? 0) >= loop.createdAt)
  return since.flatMap(({ id, turn, openedAt }) => {
    const outcome = readAgentJournalTurnOutcome(turn)
    // A compaction the user ran says nothing about the work, unless they stopped it.
    if (outcome !== 'cancellation' && isStructuredAgentSessionCommandTurnId(turn.turnId)) {
      return []
    }
    const stopFollowed = stoppedAt !== null && stoppedAt >= openedAt
    const steered = turn.steered === true || outcome === 'superseded'
    // Cut only to take a newer message, whose own turn speaks for it. Sending one to another agent
    // cancels the turn with no Stop.
    const gaveWay = steered || (outcome === 'cancellation' && !stopFollowed)
    if (gaveWay && id !== all.at(-1)?.id) {
      return []
    }
    // That message has no turn: the user stopped it before one opened, or it was lost.
    const stopped = steered ? stopFollowed : outcome === 'cancellation'
    const limit =
      outcome === 'failure' ? findInNativeChatTurn(items, id, nativeChatUsageLimitOfRow) : null
    return [
      {
        id,
        end:
          outcome === 'success' || outcome === 'failure' ? outcome : stopped ? 'cancelled' : 'cut',
        reply: structuredAgentSessionTurnReply(items, id).prose,
        limit: limit && { resetsAt: limit.resetsAt ?? null }
      }
    ]
  })
}

export async function readAeroLoopJournal(
  reads: Reads,
  loop: AeroChatLoop
): Promise<AeroLoopJournalView> {
  const operationId = loop.phase.kind === 'turn' ? loop.phase.operationId : null
  // The card first: once it left the queue, the rows read after it show where it went.
  const queued = operationId
    ? await reads.queue({ kind: 'get', messageId: operationId, facts: { reopenFloor: null } })
    : null
  const card = queued?.kind === 'get' ? queued.card : null
  const { snapshot } = await reads.operationWindow({
    ...(operationId ? { operationIds: [operationId] } : {}),
    ...(loop.seenTurn ? { itemIds: [loop.seenTurn] } : { observedSince: loop.createdAt }),
    // The newest may still run: the one before it is then the newest that ended.
    latestTurns: 2,
    withoutToolOutput: true
  })
  const stop = (await reads.latestStop())?.event
  const stoppedAt = stop && stopIsAPersons(stop.reason) ? stop.at : null
  const view = {
    turns: aeroLoopTurnsSince(snapshot, loop, stoppedAt),
    stoppedAt,
    answeredBy: null,
    queued: false,
    runningTurnId: null
  }
  if (!operationId) {
    return { ...view, message: 'unsent' }
  }
  const submission =
    snapshot.submissions.findLast((entry) => entry.queuedMessageId === operationId) ??
    snapshot.submissions.find((entry) => entry.clientMessageId === operationId)
  const restarted = submission?.rejection?.kind === 'hostRestarted'
  if (card && isUnsettledQueuedMessage(card)) {
    return { ...view, queued: true, message: restarted ? 'kept' : 'held' }
  }
  const placed = structuredAgentSessionSendTurn(snapshot, {
    clientMessageId: operationId,
    fingerprint: agentSessionSendBodyFingerprint(loop.sessionId, aeroLoopBody(loop))
  })
  switch (placed.kind) {
    case 'unsent':
    case 'none':
      if (!submission) {
        return { ...view, message: 'unsent' }
      }
      // A quit while the agent started took it back, not the user, unless they removed its card.
      return {
        ...view,
        message:
          submission.dispatchState !== 'rejected' || (restarted && card?.state !== 'withdrawn')
            ? 'lost'
            : 'withdrawn'
      }
    case 'pending':
      return { ...view, message: 'held' }
    case 'refused':
      return { ...view, message: 'refused' }
    case 'edited':
      return { ...view, message: 'delivered' }
    case 'shared':
    case 'turn': {
      const opened = placed.kind === 'turn' ? placed : placed.turn
      return {
        ...view,
        message: 'delivered',
        answeredBy: opened?.itemId ?? null,
        runningTurnId: opened?.turn.state === 'running' ? opened.turn.turnId : null
      }
    }
  }
}
