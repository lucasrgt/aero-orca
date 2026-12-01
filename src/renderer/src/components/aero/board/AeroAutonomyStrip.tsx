import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { AeroAutonomyForm } from './AeroAutonomyForm'
import type {
  AeroAutonomyChange,
  AeroAutonomySnapshot
} from '../../../../../shared/aero/aero-autonomy-panel'

export function AeroAutonomyStrip({ path }: { path: string }): React.JSX.Element {
  const t = useTranslate(),
    alive = useRef(true),
    revision = useRef(0),
    pending = useRef(0)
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
      .then(() => load())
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
