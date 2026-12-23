import { useEffect, useId, useRef, useState } from 'react'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import { AeroDecisionDecided } from './AeroDecisionDecided'
import { AeroDecisionPending } from './AeroDecisionPending'
import { AeroDismissedSuggestions } from './AeroDismissedSuggestions'
import { AeroRetriageNotice } from './AeroRetriageNotice'
import {
  retriageAnsweredAeroCard,
  useAeroCardTriage,
  type AeroCardTarget
} from './aero-card-triage-store'
import {
  announceAeroAutonomyChange,
  setAeroDecisionInbox,
  type AeroDecisionInboxLoad
} from './aero-decision-inbox-store'
import type {
  AeroDecisionInbox as Inbox,
  AeroDecisionInput
} from '../../../../../shared/aero/aero-decisions'

/** Pending and decided items of one local project; nothing decided ever leaves the list. */
export function AeroDecisionInbox({
  path,
  decisions
}: {
  path: string
  decisions: AeroDecisionInboxLoad
}): React.JSX.Element {
  const t = useTranslate(),
    id = useId(),
    alive = useRef(true),
    pending = useRef(false)
  const { inbox, error: loadError, loading, reload } = decisions
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [answered, setAnswered] = useState<AeroCardTarget | null>(null)
  const triage = useAeroCardTriage(answered)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  async function act(call: () => Promise<Inbox | null>) {
    if (pending.current) {
      return
    }
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      const result = await call()
      if (result) {
        setAeroDecisionInbox(path, result)
      }
    } catch (reason) {
      if (alive.current) {
        setError(reason instanceof Error ? reason.message : String(reason))
      }
    }
    // A refused or partly applied decision can still have changed state: reread the inbox and controls.
    announceAeroAutonomyChange()
    pending.current = false
    if (alive.current) {
      setBusy(false)
    }
  }
  const decide = (decision: AeroDecisionInput) =>
    act(async () => {
      const result = await window.api.aeroAutonomy.decide({ path, decision })
      if (decision.kind === 'question') {
        const target = { path, board: decision.board, card: decision.card }
        setAnswered(target)
        void retriageAnsweredAeroCard(target).then(reload)
      }
      return result
    })
  const reopen = (decision: string) =>
    act(() => window.api.aeroAutonomy.reopenDecision({ path, id: decision }))
  return (
    <section className="space-y-3" aria-label={t('aero.decisions.title', 'Decisions')}>
      <div className="flex items-start gap-2">
        <Switch
          id={`${id}-report`}
          checked={inbox?.reportOnly ?? false}
          disabled={busy || !inbox}
          onCheckedChange={(enabled) => {
            void act(async () => {
              await window.api.aeroAutonomy.change({
                path,
                change: { action: 'report-only', enabled, note: 'Changed from the decisions inbox' }
              })
              return null
            })
          }}
        />
        <div className="space-y-1">
          <Label variant="settings" htmlFor={`${id}-report`}>
            {t('aero.decisions.reportOnly', 'Report only')}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t(
              'aero.decisions.reportOnlyHelp',
              'This project’s decisions wait for the daily report. They stay listed here and do not count toward the badge.'
            )}
          </p>
        </div>
      </div>
      {[inbox?.autonomyError, inbox?.logError, loadError, error].map(
        (message) =>
          message && (
            <p key={message} role="alert" className="break-words text-xs text-destructive">
              {message}
            </p>
          )
      )}
      {triage.busy && (
        <p role="status" className="text-xs text-muted-foreground">
          {t(
            'aero.decisions.triagingAnswered',
            'Your answer was saved. The judge is reading the card again; this can take a few minutes.'
          )}
        </p>
      )}
      <AeroRetriageNotice triage={triage} />
      {loading && !inbox && (
        <p role="status" className="text-xs text-muted-foreground">
          {t('aero.decisions.loading', 'Loading decisions…')}
        </p>
      )}
      {inbox && (
        <Tabs defaultValue="pending">
          <TabsList variant="line" size="sm">
            <TabsTrigger value="pending">
              {t('aero.decisions.pending', 'Pending')}
              <span className="text-2xs text-muted-foreground">{inbox.pending.length}</span>
            </TabsTrigger>
            <TabsTrigger value="decided">
              {t('aero.decisions.decided', 'Decided')}
              <span className="text-2xs text-muted-foreground">{inbox.decided.length}</span>
            </TabsTrigger>
            <TabsTrigger value="dismissed">
              {t('aero.decisions.dismissedTab', 'Dismissed')}
              <span className="text-2xs text-muted-foreground">{inbox.dismissed.length}</span>
            </TabsTrigger>
          </TabsList>
          <TabsContent value="pending">
            {inbox.pending.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {t('aero.decisions.nonePending', 'Nothing waits for your decision.')}
              </p>
            ) : (
              <ul>
                {inbox.pending.map((item) => (
                  <AeroDecisionPending
                    key={item.key}
                    path={path}
                    item={item}
                    reportOnly={inbox.reportOnly}
                    busy={busy}
                    onDecide={decide}
                    onChanged={reload}
                  />
                ))}
              </ul>
            )}
          </TabsContent>
          <TabsContent value="decided">
            {inbox.decided.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {t('aero.decisions.noneDecided', 'No decisions recorded for this project yet.')}
              </p>
            ) : (
              <ul>
                {inbox.decided.map((item) => (
                  <AeroDecisionDecided
                    key={item.entry.id}
                    item={item}
                    busy={busy}
                    onReopen={reopen}
                  />
                ))}
              </ul>
            )}
          </TabsContent>
          <TabsContent value="dismissed">
            <AeroDismissedSuggestions dismissed={inbox.dismissed} busy={busy} onDecide={decide} />
          </TabsContent>
        </Tabs>
      )}
    </section>
  )
}
