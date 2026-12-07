import type { StructuredAgentSessionAdmitFreshInput } from '../delivery/structured-agent-session-input-admission'
import type { AgentJournalMessageItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionExecutionOptions } from '../../../../shared/agent-session/options/protocol/agent-session-execution-options'

/** What the host hands an adapter to dispatch one message (split out of the adapter contract to keep that file small). */
export type StructuredAgentSessionDispatchInput = {
  sessionId: string
  clientMessageId: string
  body: AgentJournalMessageItem
  /** What the person typed, before stopped history and ride-along context join `body`. */
  typedBody?: AgentJournalMessageItem
  /** Apply immutable submission choices only to this dispatch. */
  executionOptions?: AgentSessionExecutionOptions
  /** Abort only before provider write, preserving the original signal reason so the host knows it was unwritten. */
  signal?: AbortSignal
  fence: number
  /** Preserve submission time as the opened turn’s requestedAt. */
  requestedAt?: number
  beforeDispatch?: () => Promise<void>
  /** Whether the host still owns this exact child after asynchronous preparation. */
  isCurrent?: () => boolean
  admitFreshInput?: StructuredAgentSessionAdmitFreshInput
  /** Mark preparation before choices mutate the provider. */
  onInputPreparation?: () => void
  /** Checkpoint between choice application and execution-evidence capture. */
  onExecutionSnapshot?: () => void
}
