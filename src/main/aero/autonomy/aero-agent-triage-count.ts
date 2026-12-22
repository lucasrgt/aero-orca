import {
  AERO_AGENT_TRIAGES_PER_READING,
  type AeroAgentCredit
} from '../../../shared/aero/aero-agent-credit'

/** By account: the triages agents took from its latest reading. */
const taken = new Map<string, { updatedAt: number; count: number }>()

/** Counts one agent triage against the reading, or refuses it. */
export function takeAeroAgentTriage({ reading, updatedAt }: AeroAgentCredit['usage']): boolean {
  if (!reading.known || updatedAt === undefined) {
    return false
  }
  const last = taken.get(reading.accountId)
  const count = last?.updatedAt === updatedAt ? last.count : 0
  if (count >= AERO_AGENT_TRIAGES_PER_READING) {
    return false
  }
  taken.set(reading.accountId, { updatedAt, count: count + 1 })
  return true
}
