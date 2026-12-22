import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useTranslate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import type {
  AeroDispatchChange,
  AeroDispatchStatus
} from '../../../../../shared/aero/aero-autopilot-dispatch'
import { announceAeroAutonomyChange, useAeroAutonomyChanges } from './aero-decision-inbox-store'
import { aeroDispatchStateLine } from './aero-dispatch-state-line'
import { AeroHeldCards } from './AeroHeldCards'
import { AeroPolicyReview } from './AeroPolicyReview'
import { AeroNotSandboxNote } from '../unattended/AeroNotSandboxNote'

const REFRESH_MS = 30_000
const message = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

/** Switches the automatic runs of one project and says why nothing is running. */
export function AeroDispatchControl({ path }: { path: string }): React.JSX.Element {
  const t = useTranslate(),
    id = useId(),
    revision = useRef(0)
  const [status, setStatus] = useState<AeroDispatchStatus | null>(null)
  const [draft, setDraft] = useState<{ minutes?: string; budget?: string }>({})
  const [saving, setSaving] = useState(false),
    [error, setError] = useState<string | null>(null),
    [readError, setReadError] = useState<string | null>(null)
  const load = useCallback(async () => {
    const request = ++revision.current
    try {
      const next = await window.api.aeroAutonomy.dispatch({ path })
      if (request === revision.current) {
        setStatus(next)
        setReadError(null)
      }
    } catch (reason) {
      if (request === revision.current) {
        setReadError(message(reason))
      }
    }
  }, [path])
  useAeroAutonomyChanges(load)
  useEffect(() => {
    void load()
    return installWindowVisibilityInterval({
      run: () => void load(),
      intervalMs: REFRESH_MS,
      slowWhileUnfocused: true
    })
  }, [load])

  const minutes = draft.minutes ?? String(status?.limits.maxMinutes ?? '')
  const budget = draft.budget ?? String(status?.limits.maxBudgetUsd ?? '')
  const valid =
    Number.isInteger(Number(minutes)) &&
    Number(minutes) >= 1 &&
    Number(minutes) <= 120 &&
    Number(budget) >= 0.01 &&
    Number(budget) <= 100
  const edited =
    status !== null &&
    (Number(minutes) !== status.limits.maxMinutes || Number(budget) !== status.limits.maxBudgetUsd)

  async function apply(changed: Promise<AeroDispatchStatus>, onSaved?: () => void) {
    const request = ++revision.current
    setSaving(true)
    setError(null)
    await changed
      .then(
        (next) => {
          if (request === revision.current) {
            setStatus(next)
            onSaved?.()
          }
        },
        (reason: unknown) => setError(message(reason))
      )
      .finally(() => {
        setSaving(false)
        announceAeroAutonomyChange()
      })
  }
  async function save(enabled: boolean) {
    if (!status) {
      return
    }
    const limits = valid
      ? { maxMinutes: Number(minutes), maxBudgetUsd: Number(budget) }
      : status.limits
    const change: AeroDispatchChange = { enabled, ...limits }
    await apply(window.api.aeroAutonomy.setDispatch({ path, change }), () =>
      setDraft(enabled ? {} : { minutes, budget })
    )
  }

  const time = uiDateTimeFormat({ dateStyle: 'short', timeStyle: 'short' })
  const { lastStart, lastMerge, policyChange, held } = status ?? {}
  return (
    <div className="space-y-2 rounded-md border border-border p-2">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={`${id}-switch`} variant="dialog-field">
          {t('aero.dispatch.title', 'Run ready cards automatically')}
        </Label>
        <Switch
          id={`${id}-switch`}
          aria-describedby={`${id}-state`}
          checked={status?.enabled ?? false}
          disabled={!status || saving || (!status.enabled && !valid)}
          onCheckedChange={(enabled) => void save(enabled)}
        />
      </div>
      <p id={`${id}-state`} role="status" className="break-words text-xs">
        {status
          ? aeroDispatchStateLine(t, status)
          : t('aero.dispatch.reading', 'Reading the automatic runs…')}
      </p>
      {policyChange && (
        <AeroPolicyReview
          key={policyChange.digest}
          change={policyChange}
          saving={saving}
          onAccept={(digest) => void apply(window.api.aeroAutonomy.acceptPolicy({ path, digest }))}
        />
      )}
      {held && held.length > 0 && (
        <AeroHeldCards
          held={held}
          saving={saving}
          onConfirm={(cards) =>
            void apply(
              window.api.aeroAutonomy.confirmCards({
                path,
                cards: cards.map(({ card, fingerprint, attachments }) => ({
                  card,
                  fingerprint,
                  attachments
                }))
              })
            )
          }
        />
      )}
      <p className="text-xs text-muted-foreground">
        {status?.merges
          ? t(
              'aero.dispatch.explainMerge',
              'Uses your Claude quota to run each card you let run. Your authorization and the policy are at “merge”, so a fully proven delivery is merged without asking you once the CI the policy requires has passed.'
            )
          : t(
              'aero.dispatch.explain',
              'Uses your Claude quota to run each card you let run, and opens a draft PR for you to evaluate. It never merges at this level.'
            )}
      </p>
      <AeroNotSandboxNote />
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label htmlFor={`${id}-minutes`} variant="settings">
            {t('aero.dispatch.minutes', 'Minutes per run')}
          </Label>
          <Input
            id={`${id}-minutes`}
            type="number"
            min={1}
            max={120}
            step={1}
            value={minutes}
            disabled={!status || saving}
            aria-invalid={status !== null && !valid}
            onChange={(event) => setDraft({ ...draft, minutes: event.target.value })}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-budget`} variant="settings">
            {t('aero.dispatch.budget', 'USD per run')}
          </Label>
          <Input
            id={`${id}-budget`}
            type="number"
            min={0.01}
            max={100}
            step={0.5}
            value={budget}
            disabled={!status || saving}
            aria-invalid={status !== null && !valid}
            onChange={(event) => setDraft({ ...draft, budget: event.target.value })}
          />
        </div>
      </div>
      {status?.enabled && edited && (
        <Button
          size="sm"
          variant="outline"
          disabled={!valid || saving}
          onClick={() => void save(true)}
        >
          {t('aero.dispatch.saveLimits', 'Save run limits')}
        </Button>
      )}
      {lastStart && (
        <p className="break-words text-xs text-muted-foreground">
          {lastStart.state === 'refused'
            ? t('aero.dispatch.lastRefused', '{{when}}: “{{title}}” did not start. {{reason}}', {
                when: time.format(new Date(lastStart.at)),
                title: lastStart.title,
                reason: lastStart.reason
              })
            : t('aero.dispatch.lastStart', '{{when}}: started “{{title}}”.', {
                when: time.format(new Date(lastStart.at)),
                title: lastStart.title
              })}
        </p>
      )}
      {lastMerge && (
        <p className="break-words text-xs text-muted-foreground">
          {lastMerge.state === 'merged'
            ? t('aero.dispatch.merged', '{{when}}: merged “{{title}}”.', {
                when: time.format(new Date(lastMerge.at)),
                title: lastMerge.title
              })
            : lastMerge.state === 'waiting'
              ? t('aero.dispatch.mergeWaiting', '“{{title}}” waits to merge. {{reason}}', {
                  title: lastMerge.title,
                  reason: lastMerge.reason
                })
              : t(
                  'aero.dispatch.mergeStopped',
                  '“{{title}}” was not merged and is yours to evaluate. {{reason}}',
                  { title: lastMerge.title, reason: lastMerge.reason }
                )}
        </p>
      )}
      {(error ?? readError) && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error ?? readError}
        </p>
      )}
    </div>
  )
}
