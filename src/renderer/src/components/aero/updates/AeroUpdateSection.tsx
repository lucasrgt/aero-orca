import type React from 'react'
import { useCallback, useEffect, useState } from 'react'
import { Hammer, Loader2, Power, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import type { AeroUpdateStatus } from '../../../../../shared/aero/updates/aero-update-status'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { Button } from '../../ui/button'
import { SearchableSetting } from '../../settings/section-layout/SearchableSetting'
import { getAeroUpdateKeywords } from './aero-update-search'

const POLL_MS = 3000
const SHORT_COMMIT = 7

function shortCommit(commit: string | null): string {
  return commit ? commit.slice(0, SHORT_COMMIT) : ''
}

export function AeroUpdateSection(): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [status, setStatus] = useState<AeroUpdateStatus | null>(null)

  const run = useCallback((action: () => Promise<AeroUpdateStatus>) => {
    void action()
      .then(setStatus)
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : String(error))
      })
  }, [])

  useEffect(() => {
    let cancelled = false
    const refresh = (): void => {
      void window.api.aeroUpdates.get().then((next) => {
        if (!cancelled) {
          setStatus(next)
        }
      })
    }
    refresh()
    // Paused while hidden and slowed while unfocused; regaining focus refreshes at once.
    const stop = installWindowVisibilityInterval({
      run: refresh,
      intervalMs: POLL_MS,
      slowWhileUnfocused: true
    })
    return () => {
      cancelled = true
      stop()
    }
  }, [])

  const phase = status?.phase ?? 'idle'
  const busy = phase === 'checking' || phase === 'building' || phase === 'applying'
  const inert = phase === 'development' || phase === 'unsupported'
  const target = shortCommit(status?.stagedCommit ?? status?.remoteCommit ?? null)
  const logPath = status?.buildLogPath ?? ''

  return (
    <SearchableSetting
      title={t('aero.updates.title', 'Aero Orca updates')}
      description={t(
        'aero.updates.description',
        'Builds the latest fork commit on this machine and swaps it in when the app restarts or opens.'
      )}
      keywords={getAeroUpdateKeywords()}
      className="space-y-3 py-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm">
          {t('aero.updates.version', 'Aero Orca {{version}}', {
            version: status?.runningVersion ?? '…'
          })}
          {status?.runningCommit ? (
            <span className="ms-2 font-mono text-xs text-muted-foreground">
              {shortCommit(status.runningCommit)}
            </span>
          ) : null}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={busy || inert}
            onClick={() => run(window.api.aeroUpdates.check)}
          >
            {phase === 'checking' ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <RefreshCw className="size-3.5" />
            )}
            {t('aero.updates.check', 'Check now')}
          </Button>
          {phase === 'update-available' || phase === 'failed' ? (
            <Button variant="default" size="sm" onClick={() => run(window.api.aeroUpdates.build)}>
              <Hammer className="size-3.5" />
              {t('aero.updates.build', 'Build now')}
            </Button>
          ) : null}
          {phase === 'staged' ? (
            <Button variant="default" size="sm" onClick={() => run(window.api.aeroUpdates.apply)}>
              <Power className="size-3.5" />
              {t('aero.updates.apply', 'Restart to apply')}
            </Button>
          ) : null}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {phase === 'development' &&
          t('aero.updates.development', 'Development build: local updates are off.')}
        {phase === 'unsupported' &&
          t('aero.updates.unsupported', 'Local updates are Windows-only for now.')}
        {phase === 'idle' &&
          t(
            'aero.updates.idle',
            'The fork’s main branch is checked shortly after launch and every 6 hours.'
          )}
        {phase === 'checking' && t('aero.updates.checking', 'Checking the fork’s main branch…')}
        {phase === 'up-to-date' &&
          t('aero.updates.upToDate', 'Up to date with main ({{commit}}).', { commit: target })}
        {phase === 'update-available' &&
          t('aero.updates.available', 'New commit {{commit}} is on main.', { commit: target })}
        {phase === 'building' &&
          t('aero.updates.building', 'Building the update… Log: {{path}}', { path: logPath })}
        {phase === 'staged' &&
          t('aero.updates.staged', 'Update {{commit}} is built. Restart to apply it.', {
            commit: target
          })}
        {phase === 'applying' && t('aero.updates.applying', 'Restarting to apply the update…')}
        {phase === 'failed' &&
          t('aero.updates.failed', 'Update failed: {{reason}} Log: {{path}}', {
            reason: status?.failure ?? '',
            path: logPath
          })}
      </p>
      {status?.lastCheckedAt ? (
        <p className="text-xs text-muted-foreground">
          {t('aero.updates.lastChecked', 'Last checked {{time}}.', {
            time: new Intl.DateTimeFormat(locale, {
              dateStyle: 'medium',
              timeStyle: 'short'
            }).format(status.lastCheckedAt)
          })}
        </p>
      ) : null}
    </SearchableSetting>
  )
}
