import { useId, useMemo } from 'react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { useAeroDecisionInbox } from './aero-decision-inbox-store'
import { useAeroInbox } from '../inbox/aero-inbox-store'
import { useSourceControlWatchConsumer } from '../../editor/external-changes/watching/source-control-watch-consumers'

export function aeroDecisionBadgeLabel(t: Translate, count: number): string {
  return t('aero.decisions.badge', '{{count}} decisions wait for you', {
    count,
    defaultValue_one: '{{count}} decision waits for you'
  })
}

/** The Aero boards tab's count: decisions and new notes of the active project, read for local ones only. */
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
  const inbox = useAeroDecisionInbox(path).inbox
  const decisions = inbox?.badge ?? 0
  const { notes: inboxNotes, unreadable } = useAeroInbox(path)
  const notes = inboxNotes.filter((note) => !note.read && note.priority !== 'low').length
  const count = decisions + notes + (unreadable ? 1 : 0)
  // Keep the project's board folder watched while only the badge shows it, as the board panel does.
  const key = `aero-badge:${useId()}`
  const root = path ? (inbox?.root ?? path) : null
  useSourceControlWatchConsumer(
    key,
    root
      ? { worktreeId: key, worktreePath: root, connectionId: undefined, runtimeEnvironmentId: null }
      : null
  )
  const countLabel = [
    ...(decisions > 0 ? [aeroDecisionBadgeLabel(t, decisions)] : []),
    ...(unreadable ? [t('aero.inbox.bellUnreadable', 'Notes from agents cannot be read')] : []),
    ...(notes > 0
      ? [
          t('aero.inbox.badge', '{{count}} new notes from agents', {
            count: notes,
            defaultValue_one: '{{count}} new note from an agent'
          })
        ]
      : [])
  ].join(', ')
  return useMemo(() => (count > 0 ? { count, countLabel } : {}), [count, countLabel])
}
