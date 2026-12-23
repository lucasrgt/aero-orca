import { AERO_AUTO_EFFORT, AERO_AUTO_JUDGED_LEVELS } from './aero-auto-effort'

export const AERO_CARD_EFFORTS = [AERO_AUTO_EFFORT, ...AERO_AUTO_JUDGED_LEVELS] as const
export type AeroCardEffort = (typeof AERO_CARD_EFFORTS)[number]
export type AeroRunEffort = Exclude<AeroCardEffort, 'auto'>

/** Accepted from AeroFortress's cards and from labels, but an unattended run never gets them. */
const CAPPED = ['max', 'ultra', 'ultracode']

/** effort.rs `card_choice`: the level a card or label names, or undefined for Auto and for a typo. */
export function aeroCardEffortChoice(field: string): AeroRunEffort | undefined {
  const level = field.trim().toLowerCase()
  return CAPPED.includes(level) ? 'xhigh' : AERO_AUTO_JUDGED_LEVELS.find((known) => known === level)
}

/** autopilot.rs `effort_from_labels`: the first `effort:<level>` label, or undefined. */
export function aeroEffortFromLabels(labels: readonly string[]): AeroRunEffort | undefined {
  for (const label of labels) {
    const [, level] = /^effort:(.*)$/.exec(label.trim().toLowerCase()) ?? []
    const choice = level === undefined ? undefined : aeroCardEffortChoice(level)
    if (choice) {
      return choice
    }
  }
  return undefined
}

/** What a run uses: the card's own choice, or AeroFortress's default for the risk its triage found. */
export function aeroRunEffort(
  field: string,
  risk: string
): { effort: AeroRunEffort; source: 'card' | 'auto' } {
  const choice = aeroCardEffortChoice(field)
  return choice
    ? { effort: choice, source: 'card' }
    : { effort: risk === 'low' ? 'medium' : 'high', source: 'auto' }
}

/** The `claude` arguments of an effort. The API refuses `xhigh` while thinking is off. */
export const aeroRunEffortArgs = (effort: AeroRunEffort): string[] => [
  '--effort',
  effort,
  ...(effort === 'xhigh' ? ['--settings', '{"alwaysThinkingEnabled":true}'] : [])
]
