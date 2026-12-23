import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogError } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroRadarImportPlan } from '../../../../../shared/aero/radar/aero-radar-panel'
import { AERO_RADAR_MAX_FINDINGS } from '../../../../../shared/aero/radar/aero-radar-tree'
import { useAeroKnowledgeAction } from '../knowledge/use-aero-knowledge-action'
import { aeroRadarDecisionLabel, aeroRadarLensLabel } from './aero-radar-labels'
import type { AeroRadarControls } from './use-aero-radar'

function LeftOut({ plan }: { plan: AeroRadarImportPlan }): React.JSX.Element {
  const t = useTranslate()
  const { known, invalid, noRoom } = plan
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      {known > 0 && (
        <p>
          {t(
            'aero.radar.import.known',
            '{{count}} findings are already here and stay as they are.',
            {
              count: known,
              defaultValue_one: '{{count}} finding is already here and stays as it is.'
            }
          )}
        </p>
      )}
      {noRoom > 0 && (
        <p>
          {t(
            'aero.radar.import.noRoom',
            '{{count}} findings are left out: the list holds {{max}} at most.',
            {
              count: noRoom,
              max: AERO_RADAR_MAX_FINDINGS,
              defaultValue_one: '{{count}} finding is left out: the list holds {{max}} at most.'
            }
          )}
        </p>
      )}
      {invalid > 0 && (
        <p>
          {t('aero.radar.import.invalid', '{{count}} entries are not valid and are left out.', {
            count: invalid,
            defaultValue_one: '{{count}} entry is not valid and is left out.'
          })}
        </p>
      )}
    </div>
  )
}

/** Everything the import would add; only its own button adds it. */
export function AeroRadarImportDialog({
  plan,
  onClose
}: {
  plan: AeroRadarImportPlan
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { busy, error, run } = useAeroKnowledgeAction()
  const any = plan.add.length > 0
  const apply = async () => {
    let added = 0
    const done = await run(async () => {
      added = await window.api.aeroRadar.applyImport(plan.id)
    })
    if (done) {
      toast.success(
        t('aero.radar.import.done', '{{count}} findings imported', {
          count: added,
          defaultValue_one: '{{count}} finding imported'
        })
      )
      onClose()
    }
  }
  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent size="form" busy={busy}>
        <DialogHeader>
          <DialogTitle>
            {t('aero.radar.import.title', 'Import findings from AeroFortress')}
          </DialogTitle>
          <DialogDescription>
            {any
              ? t(
                  'aero.radar.import.explain',
                  'AeroFortress’s own file is only read. Radar does not dig into an imported finding or review it until you decide on it.'
                )
              : t('aero.radar.import.nothing', 'There is nothing new to import.')}
          </DialogDescription>
        </DialogHeader>
        {any && (
          <ul className="scrollbar-sleek max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {plan.add.map(({ id, title, lens, decision, pilot }) => (
              <li key={id} className="space-y-0.5 px-3 py-2">
                <div className="text-[13px] [overflow-wrap:anywhere]">{title}</div>
                <div className="text-xs text-muted-foreground">
                  {[
                    aeroRadarLensLabel(t, lens),
                    aeroRadarDecisionLabel(t, decision),
                    ...(pilot ? [t('aero.radar.pilot.title', 'Pilot')] : [])
                  ].join(' · ')}
                </div>
              </li>
            ))}
          </ul>
        )}
        <LeftOut plan={plan} />
        {error && <DialogError>{error}</DialogError>}
        <DialogFooter>
          <DialogCancel>{any ? undefined : t('aero.radar.import.close', 'Close')}</DialogCancel>
          {any && (
            <Button type="button" size="sm" disabled={busy} onClick={() => void apply()}>
              {t('aero.radar.import.confirm', 'Import {{count}} findings', {
                count: plan.add.length,
                defaultValue_one: 'Import {{count}} finding'
              })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Reads AeroFortress's findings when the owner asks, and shows them before anything is added. */
export function AeroRadarImport({ controls }: { controls: AeroRadarControls }): React.JSX.Element {
  const t = useTranslate()
  const { busy, act } = controls
  const [plan, setPlan] = useState<AeroRadarImportPlan | null>(null)
  const [missing, setMissing] = useState(false)
  const read = () =>
    act(async () => {
      const found = await window.api.aeroRadar.previewImport()
      setPlan(found)
      setMissing(found === null)
    })
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
      <Button size="xs" variant="outline" disabled={busy} onClick={() => void read()}>
        {t('aero.radar.import.start', 'Import from AeroFortress…')}
      </Button>
      {missing && (
        <p role="status" className="text-xs text-muted-foreground">
          {t('aero.radar.import.missing', 'AeroFortress has no findings on this computer.')}
        </p>
      )}
      {plan && <AeroRadarImportDialog key={plan.id} plan={plan} onClose={() => setPlan(null)} />}
    </div>
  )
}
