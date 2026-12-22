import { expect, it } from 'vitest'
import { AeroClaudeTokenMeter } from './aero-claude-token-meter'

const usage = (input: number, created: number, output: number) => ({
  input_tokens: input,
  cache_creation_input_tokens: created,
  cache_read_input_tokens: 50_000,
  output_tokens: output
})
const start = (id: string, value: object, parent: string | null = null) => ({
  type: 'stream_event',
  parent_tool_use_id: parent,
  event: { type: 'message_start', message: { id, usage: value } }
})
const delta = (value: object, parent: string | null = null) => ({
  type: 'stream_event',
  parent_tool_use_id: parent,
  event: { type: 'message_delta', usage: value }
})
const reply = (id: string, value: object, parent: string | null = null) => ({
  type: 'assistant',
  parent_tool_use_id: parent,
  message: { id, usage: value }
})

it('counts each response once however many frames restate it, subagents included', () => {
  const meter = new AeroClaudeTokenMeter()
  const frames = [
    start('m1', usage(2, 1_000, 10)),
    reply('m1', usage(2, 1_000, 10)),
    // A subagent's response runs inside the main agent's.
    start('s1', usage(5, 300, 1), 'tool-1'),
    delta(usage(5, 300, 95), 'tool-1'),
    reply('m1', usage(2, 1_000, 10)),
    delta(usage(2, 1_000, 98)),
    start('m2', usage(3, 0, 7)),
    { type: 'result', usage: usage(9_999, 9_999, 9_999) },
    delta({})
  ]
  expect(frames.reduce((sum, frame) => sum + meter.observe(frame), 0)).toBe(1_100 + 400 + 10)
})
