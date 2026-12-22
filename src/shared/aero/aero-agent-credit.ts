import type { AeroAutonomyControl, AeroAutonomyReading } from './aero-autonomy-control'

/** The reading can be minutes old, so what agents spend since does not show in it. */
export const AERO_AGENT_TRIAGES_PER_READING = 3

/** What the running app answers to a tool that would spend: its own controls, never the saved file. */
export type AeroAgentCredit = {
  armed: boolean
  /** Present when a charge was asked for: false when this reading already paid for its share. */
  charged?: boolean
  control: AeroAutonomyControl
  usage: { configDir: string; reading: AeroAutonomyReading; updatedAt?: number }
}
