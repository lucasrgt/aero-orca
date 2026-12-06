import { useMemo } from 'react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { useAeroDecisionInbox } from './aero-decision-inbox-store'

export function aeroDecisionBadgeLabel(t: Translate, count: number): string {
  return t('aero.decisions.badge', '{{count}} decisions wait for you', {
    count,
    defaultValue_one: '{{count}} decision waits for you'
  })
}

/** The Aero boards tab's count: decisions waiting in the active project, read for local ones only. */
export function useAeroBoardBadge(
  repo:
    | { path: string; connectionId?: string | null; executionHostId?: string | null }
    | null
    | undefined
): { count?: number; countLabel?: string } {
  const t = useTranslate()
  // Re-render on a language change so the label follows it.
  useUiLanguageRevision()
  const path = repo && getRepoExecutionHostId(repo) === 'local' ? repo.path : null
  const count = useAeroDecisionInbox(path).inbox?.badge ?? 0
  const countLabel = count > 0 ? aeroDecisionBadgeLabel(t, count) : ''
  return useMemo(() => (count > 0 ? { count, countLabel } : {}), [count, countLabel])
}
