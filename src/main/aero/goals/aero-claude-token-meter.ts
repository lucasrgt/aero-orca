import { claudeTokenUsage } from '../../claude/context-usage/claude-context-usage'

const MAX_MESSAGES = 200

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const record = (value: unknown): Record<string, unknown> | null => (isRecord(value) ? value : null)

/** Tokens a Claude session spends, from its own frames: input and output, cached reads left out.
 *  One response is restated by several frames, so each counts only what it adds to its message. */
export class AeroClaudeTokenMeter {
  /** The response each stream is writing: the main agent's, and one per running subagent. */
  private readonly open = new Map<string, string>()
  private readonly counted = new Map<string, number>()

  /** The new tokens this frame reports. */
  observe(frame: Record<string, unknown>): number {
    const stream = typeof frame.parent_tool_use_id === 'string' ? frame.parent_tool_use_id : ''
    if (frame.type === 'assistant') {
      const message = record(frame.message)
      return this.add(message?.id, message?.usage)
    }
    const event = frame.type === 'stream_event' ? record(frame.event) : null
    if (event?.type === 'message_start') {
      const message = record(event.message)
      if (typeof message?.id === 'string') {
        this.open.set(stream, message.id)
      }
      return this.add(message?.id, message?.usage)
    }
    return event?.type === 'message_delta' ? this.add(this.open.get(stream), event.usage) : 0
  }

  private add(id: unknown, value: unknown): number {
    const usage = typeof id === 'string' ? claudeTokenUsage(value) : null
    if (!usage || typeof id !== 'string') {
      return 0
    }
    const total = usage.inputTokens + usage.cacheCreationInputTokens + usage.outputTokens
    const before = this.counted.get(id) ?? 0
    if (total <= before) {
      return 0
    }
    this.counted.set(id, total)
    if (this.counted.size > MAX_MESSAGES) {
      this.counted.delete(this.counted.keys().next().value!)
    }
    return total - before
  }
}
