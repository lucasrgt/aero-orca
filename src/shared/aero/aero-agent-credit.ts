import type { AeroAutonomyControl, AeroAutonomyReading } from './aero-autonomy-control'

/** What the running app answers to a tool that would spend: its own controls, never the saved file. */
export type AeroAgentCredit = {
  armed: boolean
  control: AeroAutonomyControl
  usage: { configDir: string; reading: AeroAutonomyReading; updatedAt?: number }
}
