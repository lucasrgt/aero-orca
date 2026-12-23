import type {
  SessionOptionDescriptor,
  SessionOptionSelectChoice
} from '../native-chat/input/native-chat-session-options'

// Auto effort: a native-chat choice that is not a provider level. A lean judge picks low..xhigh per
// substantive prompt; the provider only ever receives the concrete level.

export const AERO_AUTO_EFFORT = 'auto'
/** No previous pick and no judge answer: the effort Claude chats ran before Auto existed. */
export const AERO_AUTO_EFFORT_FALLBACK = 'high'
/** The judge's range. `max` is deliberately out of it. */
export const AERO_AUTO_JUDGED_LEVELS = ['low', 'medium', 'high', 'xhigh'] as const

export const AERO_AUTO_EFFORT_CHOICE: SessionOptionSelectChoice = {
  value: AERO_AUTO_EFFORT,
  label: 'Auto'
}

/** Claude effort values only native chat understands; terminal launches never put them on argv. */
export function isClaudeChatOnlyEffort(value: unknown): boolean {
  const effort = typeof value === 'string' ? value.trim() : undefined
  return effort === 'ultracode' || effort === AERO_AUTO_EFFORT
}

export function aeroAutoJudgedLevel(
  value: unknown
): (typeof AERO_AUTO_JUDGED_LEVELS)[number] | undefined {
  return AERO_AUTO_JUDGED_LEVELS.find((level) => level === value)
}

/** The effort row names what Auto runs on ("Auto (Medium)"); the selection itself stays Auto. */
export function withAeroAutoEffortPick(
  option: SessionOptionDescriptor,
  agent: string,
  picked: string | undefined
): SessionOptionDescriptor {
  const { kind } = option
  if (
    option.id !== 'effort' ||
    agent !== 'claude' ||
    kind.type !== 'select' ||
    kind.currentValue !== AERO_AUTO_EFFORT ||
    !aeroAutoJudgedLevel(picked)
  ) {
    return option
  }
  const choices = kind.choices.map((choice) =>
    choice.value === AERO_AUTO_EFFORT ? { ...choice, picked } : choice
  )
  return { ...option, kind: { ...kind, choices } }
}
