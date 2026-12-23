import {
  absentAeroAutopilotReading,
  parseAeroAutopilotPolicy,
  type AeroAutopilotPolicy
} from '../../../shared/aero/aero-autopilot-policy'
import type { AeroIntakePolicyProblem } from '../../../shared/aero/intake/aero-suggest-gate'
import { allowsAeroSuggestions } from '../../../shared/aero/intake/aero-suggest-plan'
import { aeroPolicyChange, readAeroPolicyText } from '../autonomy/aero-policy-pins'

export type AeroIntakePolicy = {
  policy: AeroAutopilotPolicy
  fileExists: boolean
  /** What stops the policy from allowing suggestions and imports, or undefined. */
  problem?: AeroIntakePolicyProblem
}

/** The policy an owner accepted, read for the `suggest` level. Without a file the defaults hold. */
export async function readAeroIntakePolicy(root: string): Promise<AeroIntakePolicy> {
  const text = await readAeroPolicyText(root)
  const reading =
    typeof text === 'string' ? parseAeroAutopilotPolicy(text) : absentAeroAutopilotReading()
  const { policy, fileExists } = reading
  if (text === undefined) {
    return { policy, fileExists: true, problem: { code: 'policy-invalid' } }
  }
  if (aeroPolicyChange(root, text)) {
    return { policy, fileExists, problem: { code: 'policy-changed' } }
  }
  if (!reading.valid) {
    const detail = reading.errors.join('; ')
    return { policy, fileExists, problem: { code: 'policy-invalid', detail } }
  }
  return allowsAeroSuggestions(reading.level)
    ? { policy, fileExists }
    : { policy, fileExists, problem: { code: 'policy-level', detail: reading.level } }
}
