import { useTranslate } from '@/i18n/use-translate'
import type { AeroFact } from '../../../../../shared/aero/aero-facts'
import { AeroFactRow } from './AeroFactRow'

const names = (t: ReturnType<typeof useTranslate>): Record<string, string> => ({
  level: t('aero.unattended.policy', 'Project policy'),
  base_branch: t('aero.unattended.baseBranch', 'Base branch'),
  'checks.test': t('aero.unattended.test', 'Test command'),
  'checks.build': t('aero.unattended.build', 'Build command'),
  'checks.e2e': t('aero.unattended.e2e', 'E2E command'),
  'checks.doctor': t('aero.unattended.doctor', 'Doctor command'),
  daily_runs: t('aero.unattended.dailyRuns', 'Runs per day'),
  weekly_reserve_pct: t('aero.unattended.reserve', 'Weekly reserve (%)'),
  'merge.require_ci': t('aero.unattended.ci', 'Before a merge'),
  'merge.required_checks': t('aero.unattended.requiredChecks', 'Required CI checks'),
  'merge.protected_paths': t('aero.unattended.protected', 'Protected paths')
})

/** The whole policy: the settings with a name first, then every other one under its own key. */
export function AeroPolicyFacts({
  facts,
  changed
}: {
  facts: AeroFact[]
  changed: ReadonlySet<string>
}): React.JSX.Element {
  const t = useTranslate()
  const known = names(t)
  const order = Object.keys(known)
  const named = facts
    .filter(({ key }) => Object.hasOwn(known, key))
    .toSorted((left, right) => order.indexOf(left.key) - order.indexOf(right.key))
  const other = facts.filter(({ key }) => !Object.hasOwn(known, key))
  return (
    <>
      {[...named, ...other].map(({ key, value }) => (
        <AeroFactRow
          key={key}
          name={Object.hasOwn(known, key) ? known[key] : key}
          code={value !== '' && key !== 'merge.require_ci'}
          changed={changed.has(`policy.${key}`)}
        >
          {key === 'merge.require_ci'
            ? value === 'true'
              ? t('aero.unattended.ciRequired', 'the CI must pass')
              : t('aero.unattended.ciNotRequired', 'the CI is not required')
            : value || t('aero.unattended.none', 'none')}
        </AeroFactRow>
      ))}
    </>
  )
}
