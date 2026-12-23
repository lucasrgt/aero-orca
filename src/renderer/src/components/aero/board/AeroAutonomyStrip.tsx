import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription
} from '@/components/ui/sheet'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useTranslate } from '@/i18n/use-translate'
import { AeroAutonomyForm } from './AeroAutonomyForm'
import { AeroSpendBudget } from '../spend/AeroSpendBudget'
import { AeroDailyReport } from './AeroDailyReport'
import { AeroDispatchControl } from './AeroDispatchControl'
import { AeroIntakeControl } from './AeroIntakeControl'
import { AeroProjectOrder } from './AeroProjectOrder'
import { AeroUnattendedPaused } from '../unattended/AeroUnattendedPaused'
import { announceAeroAutonomyChange, useAeroAutonomyChanges } from './aero-decision-inbox-store'
import type {
  AeroAutonomyChange,
  AeroAutonomySnapshot
} from '../../../../../shared/aero/aero-autonomy-panel'

export function AeroAutonomyStrip({ path }: { path: string }): React.JSX.Element {
  const t = useTranslate(),
    alive = useRef(true),
    revision = useRef(0),
    pending = useRef(0)
  const [paceOpen, setPaceOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<AeroAutonomySnapshot | null>(null)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    // Saved decisions remount the form with fresh values; keep it open across them.
    [open, setOpen] = useState(false)
  const load = useCallback(
    async (refresh = false) => {
      const request = ++revision.current
      try {
        const value = await window.api.aeroAutonomy.get({ path, refresh })
        if (alive.current && request === revision.current) {
          setSnapshot(value)
        }
      } catch (reason) {
        if (alive.current && request === revision.current) {
          setError(reason instanceof Error ? reason.message : String(reason))
        }
      }
    },
    [path]
  )
  // Decisions in the inbox change these controls, and these controls change what the inbox asks.
  useAeroAutonomyChanges(load)
  useEffect(() => {
    alive.current = true
    void load()
    const dispose = window.api.rateLimits.onUpdate(() => {
      void load()
    })
    return () => {
      alive.current = false
      dispose()
    }
  }, [load])
  async function change(value: AeroAutonomyChange) {
    if (pending.current && value.action !== 'stop') {
      return
    }
    pending.current++
    setBusy(true)
    setError(null)
    await window.api.aeroAutonomy
      .change({ path: value.action === 'grant' ? path : undefined, change: value })
      .catch((reason: unknown) => {
        if (alive.current) {
          setError(reason instanceof Error ? reason.message : String(reason))
        }
      })
      .finally(() => {
        pending.current--
        if (alive.current) {
          setBusy(pending.current > 0)
        }
        announceAeroAutonomyChange()
      })
  }
  return (
    <section
      className="space-y-2 border-t border-border pt-2"
      aria-label={t('aero.autonomy.title', 'Autonomy controls')}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold">{t('aero.autonomy.title', 'Autonomy controls')}</h3>
        <Button
          size="sm"
          variant={snapshot?.control.stop.engaged ? 'outline' : 'destructive'}
          onClick={() => {
            void change({
              action: 'stop',
              engaged: !snapshot?.control.stop.engaged,
              note: 'Changed from the Autonomy controls'
            })
          }}
        >
          {snapshot?.control.stop.engaged
            ? t('aero.autonomy.resume', 'Resume Aero autonomy')
            : t('aero.autonomy.stop', 'Stop Aero autonomy')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          'aero.autonomy.scope',
          'Stops Aero-owned work. Orca bots and automations are not affected. A PR already being published finishes safely.'
        )}
      </p>
      <Button size="sm" variant="outline" className="w-full" onClick={() => setPaceOpen(true)}>
        {t('aero.autonomy.weeklyUsed', 'Weekly quota used')}:{' '}
        {snapshot?.reading.known ? `${snapshot.reading.usedPct.toFixed(1)}%` : '—'}
        {' · '}
        {t('aero.autonomy.ceiling', 'Current ceiling')}: {snapshot?.decision.ceiling ?? '—'}%
      </Button>
      <Sheet open={paceOpen} onOpenChange={setPaceOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{t('aero.autonomy.paceTitle', 'Weekly credit pace')}</SheetTitle>
            <SheetDescription>
              {t(
                'aero.autonomy.paceDescription',
                'Scheduled ceilings, not a prediction of actual spending. Your reserve is the remainder of the weekly budget.'
              )}
            </SheetDescription>
          </SheetHeader>
          <div className="space-y-3 p-4 text-xs">
            {snapshot?.reading.known ? (
              <>
                <Progress
                  value={snapshot.reading.usedPct}
                  aria-label={t('aero.autonomy.weeklyUsed', 'Weekly quota used')}
                />
                <p>
                  {snapshot.reading.usedPct.toFixed(1)}% ·{' '}
                  {t('aero.autonomy.reset', 'Quota resets')}:{' '}
                  {uiDateTimeFormat({ dateStyle: 'medium', timeStyle: 'short' }).format(
                    snapshot.reading.resetsAt
                  )}
                </p>
              </>
            ) : (
              <p role="status">
                {snapshot && !snapshot.reading.known
                  ? snapshot.reading.reason
                  : t('aero.autonomy.usageUnknown', 'Usage is unavailable')}
              </p>
            )}
            {snapshot?.pace?.map(({ at, ceiling }) => {
              const label = uiDateTimeFormat({
                weekday: 'short',
                hour: 'numeric',
                minute: '2-digit'
              }).format(at)
              return (
                <div key={at} className="space-y-1">
                  <p>
                    {label}: {ceiling === null ? '—' : `${ceiling}%`}
                  </p>
                  <Progress value={ceiling ?? 0} aria-label={label} />
                </div>
              )
            })}
            <p>
              {t('aero.autonomy.freePace', 'Friday 17:00 – Sunday 04:00')}:{' '}
              {snapshot?.freeCeiling ?? snapshot?.control.credit?.freePct ?? 100}%
            </p>
            <p>
              {t(
                'aero.autonomy.resetGuard',
                'Every window ends at the quota reset. A new week waits for your own Claude activity. Outside these windows, approve a work block.'
              )}
            </p>
          </div>
        </SheetContent>
      </Sheet>
      {snapshot?.paused ? (
        <AeroUnattendedPaused />
      ) : (
        <>
          {snapshot && (
            <AeroAutonomyForm
              key={snapshot.control.history.at(-1)?.id ?? 'initial'}
              snapshot={snapshot}
              busy={busy}
              open={open}
              onOpenChange={setOpen}
              onChange={change}
            />
          )}
          <AeroDispatchControl path={path} />
          <AeroIntakeControl path={path} />
          <AeroProjectOrder />
        </>
      )}
      <AeroSpendBudget />
      <AeroDailyReport path={path} />
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          setError(null)
          void load(true)
        }}
      >
        {t('aero.autonomy.refresh', 'Refresh usage and controls')}
      </Button>
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
