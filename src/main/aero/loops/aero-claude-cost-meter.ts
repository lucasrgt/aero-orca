import { claudeTokenUsage } from '../../claude/context-usage/claude-context-usage'
import { estimateCostUsd, longContextTurnTokens } from '../../claude-usage/claude-model-pricing'
import type { ClaudeUsageTokenTotals } from '../../claude-usage/types'

const MAX_MESSAGES = 200
/** The dearest rates Orca knows: a model with no known price must not read as free. */
const UNKNOWN_MODEL_RATES = 'claude-opus-4-1'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null
const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0

type Priced = { model: string | null; tokens: ClaudeUsageTokenTotals; usd: number }

function price(model: string | null, tokens: ClaudeUsageTokenTotals): number {
  const longContext = longContextTurnTokens(model, tokens)
  const billable = { ...tokens, ...(longContext ? { longContext } : {}) }
  return estimateCostUsd(model, billable) ?? estimateCostUsd(UNKNOWN_MODEL_RATES, tokens) ?? 0
}

/** Dollars a Claude chat spends, from its own frames at Orca's price table, subagents included.
 *  Several frames restate one response, so each adds only what its message had not cost yet. */
export class AeroClaudeCostMeter {
  /** The response each stream is writing: the main agent's, and one per running subagent. */
  private readonly open = new Map<string, string>()
  private readonly messages = new Map<string, Priced>()

  /** The new dollars this frame reports. */
  observe(frame: Record<string, unknown>): number {
    const stream = typeof frame.parent_tool_use_id === 'string' ? frame.parent_tool_use_id : ''
    if (frame.type === 'assistant') {
      return this.add(frame.message)
    }
    const event = frame.type === 'stream_event' && isRecord(frame.event) ? frame.event : null
    if (event?.type === 'message_start') {
      if (isRecord(event.message) && typeof event.message.id === 'string') {
        this.open.set(stream, event.message.id)
      }
      return this.add(event.message)
    }
    return event?.type === 'message_delta'
      ? this.add({ id: this.open.get(stream), usage: event.usage })
      : 0
  }

  private add(message: unknown): number {
    if (!isRecord(message) || typeof message.id !== 'string') {
      return 0
    }
    const usage = claudeTokenUsage(message.usage)
    if (!usage) {
      return 0
    }
    const created =
      isRecord(message.usage) && isRecord(message.usage.cache_creation)
        ? message.usage.cache_creation
        : {}
    const before = this.messages.get(message.id)
    const model = typeof message.model === 'string' ? message.model : (before?.model ?? null)
    const most = (key: keyof ClaudeUsageTokenTotals, value: number): number =>
      Math.max(before?.tokens[key] ?? 0, value)
    const tokens = {
      inputTokens: most('inputTokens', usage.inputTokens),
      outputTokens: most('outputTokens', usage.outputTokens),
      cacheReadTokens: most('cacheReadTokens', usage.cacheReadInputTokens),
      cacheWriteTokens: most('cacheWriteTokens', usage.cacheCreationInputTokens),
      cacheWrite1hTokens: most('cacheWrite1hTokens', count(created.ephemeral_1h_input_tokens))
    }
    const usd = Math.max(before?.usd ?? 0, price(model, tokens))
    this.messages.set(message.id, { model, tokens, usd })
    if (this.messages.size > MAX_MESSAGES) {
      this.messages.delete(this.messages.keys().next().value!)
    }
    return usd - (before?.usd ?? 0)
  }
}
