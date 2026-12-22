import { useCallback, useEffect, useRef, useState } from 'react'
import type React from 'react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useTranslate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { Button } from '@/components/ui/button'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { SettingsRow, SettingsSwitchRow } from '../../settings/form-controls/SettingsFormControls'
import {
  AERO_OPENER_DEFAULT_SCHEDULE,
  type AeroOpenerChange,
  type AeroOpenerStatus
} from '../../../../../shared/aero/aero-window-opener'
import { useAeroAutonomyChanges } from '../board/aero-decision-inbox-store'
import { setAeroUnattendedReviewOpen } from '../unattended/aero-unattended-review-store'
import { AeroWindowOpenerTimes } from './AeroWindowOpenerTimes'
import { AERO_WINDOW_OPENER_ANCHOR } from './aero-window-opener-search'
import { aeroOpenerLastLine, aeroOpenerStateLine } from './aero-window-opener-state-line'

const REFRESH_MS = 60_000
const DAYS = [0, 1, 2, 3, 4, 5, 6]
const message = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

/** Settings > General: opens the Claude 5-hour window at chosen times. */
export function AeroWindowOpenerGroup(): React.JSX.Element {
  const t = useTranslate(),
    revision = useRef(0)
  const [status, setStatus] = useState<AeroOpenerStatus | null>(null)
  const [saving, setSaving] = useState(false),
    [error, setError] = useState<string | null>(null)
  const read = useCallback(async (request: Promise<AeroOpenerStatus>) => {
    const current = ++revision.current
    try {
      const next = await request
      if (current === revision.current) {
        setStatus(next)
      }
    } catch (reason) {
      setError(message(reason))
    }
  }, [])
  const load = useCallback(() => void read(window.api.aeroAutonomy.opener()), [read])
  useAeroAutonomyChanges(load)
  useEffect(() => {
    load()
    return installWindowVisibilityInterval({
      run: load,
      intervalMs: REFRESH_MS,
      slowWhileUnfocused: true
    })
  }, [load])

  const schedule = status?.schedule ?? AERO_OPENER_DEFAULT_SCHEDULE,
    enabled = status?.enabled ?? false,
    disabled = !status || saving
  const save = (change: Partial<AeroOpenerChange>) => {
    setSaving(true)
    setError(null)
    void read(window.api.aeroAutonomy.setOpener({ enabled, schedule, ...change })).then(() =>
      setSaving(false)
    )
  }
  const weekday = uiDateTimeFormat({ weekday: 'short' })
  return (
    <SettingsGroup
      id={AERO_WINDOW_OPENER_ANCHOR}
      title={t('aero.windowOpener.title', 'Claude 5-hour window')}
    >
      <SettingsSwitchRow
        label={t('aero.windowOpener.enable', 'Open the window at set times')}
        description={t(
          'aero.windowOpener.enableDescription',
          'Sends one very small Claude request at each time, so the 5-hour window starts early and resets early. At most one per window, only while Aero Orca is open, and never while Aero autonomy is stopped.'
        )}
        checked={enabled}
        disabled={disabled}
        onChange={(next) => save({ enabled: next })}
        note={
          <div className="space-y-1 text-xs">
            {status && <p role="status">{aeroOpenerStateLine(t, status)}</p>}
            {status?.enabled && status.paused && (
              <Button size="sm" variant="outline" onClick={() => setAeroUnattendedReviewOpen(true)}>
                {t('aero.unattended.review', 'Review and resume')}
              </Button>
            )}
            {status?.last && (
              <p className="break-words text-muted-foreground">
                {aeroOpenerLastLine(t, status.last)}
              </p>
            )}
            {error && (
              <p role="alert" className="break-words text-destructive">
                {error}
              </p>
            )}
          </div>
        }
      />
      <SettingsRow
        label={t('aero.windowOpener.days', 'Days')}
        control={
          <ToggleGroup
            type="multiple"
            variant="outline"
            size="sm"
            aria-label={t('aero.windowOpener.days', 'Days')}
            value={schedule.days.map(String)}
            disabled={disabled}
            onValueChange={(days) => {
              if (days.length > 0) {
                save({ schedule: { ...schedule, days: days.map(Number).toSorted() } })
              }
            }}
          >
            {DAYS.map((day) => (
              <ToggleGroupItem key={day} value={String(day)}>
                {/* 2023-01-01 was a Sunday. */}
                {weekday.format(new Date(2023, 0, 1 + day))}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        }
      />
      <SettingsRow
        label={t('aero.windowOpener.times', 'Times')}
        description={t(
          'aero.windowOpener.timesDescription',
          'Your computer’s clock. Five hours apart keeps one window right after another.'
        )}
        control={
          <AeroWindowOpenerTimes
            times={schedule.times}
            disabled={disabled}
            onChange={(times) => save({ schedule: { ...schedule, times } })}
          />
        }
      />
    </SettingsGroup>
  )
}
