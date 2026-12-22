import type { AeroChatLoop } from '../../../shared/aero/aero-chat-loop'

export type AeroLoopSignal =
  | { kind: 'stop' }
  | { kind: 'wait'; minutes: number | null }
  | { kind: 'continue' }
  | { kind: 'none' }

const WAIT = /^⟦LOOP-WAIT(?:\s*:\s*(\d+)\s*)?⟧$/

/** Only the reply's last line signals: a sentinel quoted in the prose never ends a loop. */
export function readAeroLoopSignal(reply: string): AeroLoopSignal {
  const last = reply.trimEnd().split('\n').at(-1)?.trim() ?? ''
  // Models often wrap the line in emphasis or code marks.
  const line = last.replace(/^[*_`]+|[*_`]+$/g, '')
  if (line === '⟦LOOP-STOP⟧') {
    return { kind: 'stop' }
  }
  if (line === '⟦LOOP-CONTINUE⟧') {
    return { kind: 'continue' }
  }
  const wait = WAIT.exec(line)
  if (!wait) {
    return { kind: 'none' }
  }
  const minutes = wait[1] === undefined ? null : Number(wait[1])
  return {
    kind: 'wait',
    minutes: minutes !== null && minutes >= 1 && minutes <= 60 ? minutes : null
  }
}

const PROTOCOL = [
  'Continue from what is already done, and follow anything the user has said in this chat since the loop started.',
  'End your final message with exactly one of these as its last line:',
  '⟦LOOP-STOP⟧ when the objective is complete, or you cannot go further (say why).',
  '⟦LOOP-CONTINUE⟧ when there is more to do now.',
  '⟦LOOP-WAIT:<minutes>⟧ when the only thing left is to wait for something external (1 to 60).'
].join('\n')

export const AERO_LOOP_MESSAGE_MARK = '[Loop: turn '

/** The same words for the same loop state: a repeated send must match its first fingerprint. */
export function aeroLoopMessage(loop: AeroChatLoop): string {
  const phase = loop.phase.kind === 'turn' ? loop.phase : null
  const parts = [
    // First, so a prompt that is a slash command still runs as one.
    loop.prompt,
    ...(phase?.handoff ? [phase.handoff] : []),
    [
      `${AERO_LOOP_MESSAGE_MARK}${loop.turn} of ${loop.max}] Aero Orca sends this message again after every turn until you signal that it is done.`,
      ...(phase?.retry
        ? ['The previous attempt at this turn was cut off: check what it already did first.']
        : []),
      PROTOCOL
    ].join('\n')
  ]
  return parts.join('\n\n---\n\n')
}
