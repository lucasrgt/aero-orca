import { mutateAeroAutonomyControl } from '../autonomy/aero-autonomy-store'
import type { AutonomySettingsPlan } from './aero-import-autonomy-settings'

const NOTE = 'Imported from AeroFortress autopilot.json'

/**
 * Writes the planned budgets through Orca's own autonomy store (its schema and history), into a
 * profile that is still being built. A free-window ceiling of 100% is Orca's default and is not written.
 */
export async function writeAeroAutonomySettings(
  profile: string,
  plan: Pick<AutonomySettingsPlan, 'weeklyBudgetPct' | 'freeBudgetPct'>
): Promise<void> {
  if (plan.freeBudgetPct !== null && plan.freeBudgetPct < 100) {
    await mutateAeroAutonomyControl(profile, '', {
      action: 'free-budget',
      pct: plan.freeBudgetPct,
      note: `${NOTE} (credit reserve and margin)`
    })
  }
  if (plan.weeklyBudgetPct !== null) {
    await mutateAeroAutonomyControl(profile, '', {
      action: 'budget',
      pct: plan.weeklyBudgetPct,
      note: `${NOTE} (credit reserve and margin)`
    })
  }
}
