import { useTranslate } from '@/i18n/use-translate'
import type { AeroArmingProject } from '../../../../../shared/aero/aero-autonomy-arming'

function Fact({ name, children }: { name: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-2">
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="[overflow-wrap:anywhere]">{children}</dd>
    </div>
  )
}

/** One project of the saved proposal: what may start, how far it goes, and the policy behind it. */
export function AeroArmingProjectCard({
  project
}: {
  project: AeroArmingProject
}): React.JSX.Element {
  const t = useTranslate()
  const { path, level, limits, merges, policy, curator, cards } = project
  const name = path.split(/[\\/]/).findLast(Boolean) ?? path
  const none = t('aero.unattended.none', 'none')
  return (
    <li className="space-y-1.5 rounded-md border border-border p-3">
      <div>
        <h4 className="text-sm font-medium [overflow-wrap:anywhere]">{name}</h4>
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{path}</p>
      </div>
      <p className={merges ? 'text-xs font-medium text-status-warning-text' : 'text-xs'}>
        {merges
          ? t(
              'aero.unattended.merges',
              'Runs ready cards and merges proven deliveries without asking you.'
            )
          : limits
            ? t(
                'aero.unattended.automatic',
                'Runs ready cards without asking and opens draft PRs. It does not merge.'
              )
            : t('aero.unattended.manual', 'Runs only the cards you approve one by one.')}
      </p>
      <dl className="space-y-1 text-xs">
        <Fact name={t('aero.unattended.level', 'Your authorization')}>{level}</Fact>
        {limits && (
          <Fact name={t('aero.unattended.limits', 'Each run')}>
            {t('aero.unattended.limitsValue', 'up to {{minutes}} min and US${{budget}}', {
              minutes: limits.maxMinutes,
              budget: limits.maxBudgetUsd
            })}
          </Fact>
        )}
        {policy.state === 'valid' ? (
          <>
            <Fact name={t('aero.unattended.policy', 'Project policy')}>{policy.level}</Fact>
            <Fact name={t('aero.unattended.test', 'Test command')}>
              <code>{policy.test || none}</code>
            </Fact>
            <Fact name={t('aero.unattended.build', 'Build command')}>
              <code>{policy.build || none}</code>
            </Fact>
            <Fact name={t('aero.unattended.ci', 'Before a merge')}>
              {[
                policy.requireCi
                  ? t('aero.unattended.ciRequired', 'the CI must pass')
                  : t('aero.unattended.ciNotRequired', 'the CI is not required'),
                ...policy.requiredChecks
              ].join(' · ')}
            </Fact>
            <Fact name={t('aero.unattended.protected', 'Protected paths')}>
              {policy.protectedPaths.join(', ') || none}
            </Fact>
          </>
        ) : (
          <Fact name={t('aero.unattended.policy', 'Project policy')}>
            {policy.state === 'missing'
              ? t('aero.unattended.policyMissing', 'missing, so nothing can run')
              : t('aero.unattended.policyInvalid', 'cannot be used, so nothing can run')}
          </Fact>
        )}
        {limits && (
          <Fact name={t('aero.unattended.cards', 'Ready cards')}>{cards.join(' · ') || none}</Fact>
        )}
        {curator && (
          <Fact name={t('aero.unattended.curator', 'Curator')}>
            {t('aero.unattended.curatorOn', 'reads each finished chat and proposes notes')}
          </Fact>
        )}
      </dl>
    </li>
  )
}
