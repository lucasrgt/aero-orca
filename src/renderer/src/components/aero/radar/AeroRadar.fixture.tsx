import { aeroRadarHeat } from '../../../../../shared/aero/radar/aero-radar-heat'
import type {
  AeroRadarCard,
  AeroRadarState
} from '../../../../../shared/aero/radar/aero-radar-panel'
import { defaultAeroRadarSettings } from '../../../../../shared/aero/radar/aero-radar-settings'
import {
  newAeroRadarFinding,
  type AeroRadarFinding
} from '../../../../../shared/aero/radar/aero-radar-tree'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { AeroRadarFindings } from './AeroRadarFindings'
import { AeroRadarFindingView } from './AeroRadarFindingView'
import { AeroRadarImportDialog } from './AeroRadarImport'
import { AeroRadarSettingsForm } from './AeroRadarSettingsForm'

const settings = { ...defaultAeroRadarSettings(), pilots_enabled: true }
const card = (more: Partial<AeroRadarFinding>): AeroRadarCard => {
  const finding = newAeroRadarFinding({
    id: 'dentists',
    title: 'Recall reminders for small dental clinics',
    lens: 'market-gaps',
    summary: 'Clinics lose patients who never book the next cleaning.',
    depth: 2,
    explored: true,
    monthly_brl_low: 1500,
    monthly_brl_high: 4000,
    months_to_first_income: 2,
    hours_per_week: 4,
    capital_brl: 200,
    complexity: 2,
    evidence_strength: 4,
    board: {
      at: '2026-12-20T10:00:00.000Z',
      verdict: 'pilot',
      rationale: 'Clinics already pay for this by hand.',
      next_question: 'Will a clinic answer a landing page?',
      scores: {
        autonomy: 5,
        saturation: 2,
        user_effort: 2,
        credential_barrier: 1,
        legal_risk: 2,
        demand: 4
      },
      advisors: [],
      children_seen: 0
    },
    ...more
  })
  return { ...finding, heat: aeroRadarHeat(finding, settings), rank: 1 }
}
const pilot: NonNullable<AeroRadarFinding['pilot']> = {
  status: 'ready',
  folder: 'recall-reminders-for-small-dental-clinic-dentis',
  started_at: '',
  finished_at: '',
  decided_at: '',
  summary: 'A landing page and a small script that lists the patients who are due for a visit.',
  how_to_run: 'node app.js\nnode --test',
  needs: ['A domain name', 'One clinic willing to test it'],
  error: ''
}
const written = card({ pilot })
const imported = card({ id: 'old', title: 'Templates for newsletters', board: null, held: true })
const state = (more: Partial<AeroRadarState> = {}): AeroRadarState => ({
  settings,
  settingsDamaged: false,
  active: false,
  waitsForResume: null,
  running: null,
  next: { origin: 'scan', title: null },
  blocked: { code: 'inactive' },
  manualBlocked: null,
  pilotBlocked: null,
  today: { rounds: 0, scans: 0, autoDigs: 0, boards: 0, pilots: 0 },
  last: null,
  treeError: null,
  problem: null,
  findings: [],
  reports: [],
  ...more
})
const view = (shown: AeroRadarCard, more?: Partial<AeroRadarState>) =>
  defineFixture({
    width: 360,
    render: () => (
      <AeroRadarFindingView
        card={shown}
        parent={undefined}
        deeper={[]}
        state={state(more)}
        controls={{ state: undefined, error: null, busy: false, version: 0, act: async () => true }}
        onBack={() => {}}
        onOpen={() => {}}
      />
    )
  })

export const pilotOffered = view(card({}))
export const pilotsOff = view(card({}), { pilotBlocked: { code: 'pilots-off' } })
export const pilotWaits = view(written)
export const pilotFailed = view(
  card({ pilot: { ...pilot, status: 'failed', summary: '', needs: [], error: 'timeout' } })
)
export const importedFinding = view(imported)

export const list = defineFixture({
  width: 360,
  render: () => (
    <div className="p-3">
      <AeroRadarFindings findings={[written, imported]} onOpen={() => {}} />
    </div>
  )
})

export const settingsForm = defineFixture({
  width: 360,
  render: () => (
    <div className="p-3">
      <AeroRadarSettingsForm
        settings={settings}
        controls={{ state: undefined, error: null, busy: false, version: 0, act: async () => true }}
      />
    </div>
  )
})

export const importPreview = defineFixture({
  width: 700,
  render: () => (
    <div className="h-120">
      <AeroRadarImportDialog
        plan={{
          id: 'plan',
          add: [
            { ...imported, pilot: false },
            { ...written, decision: 'deeper', pilot: true }
          ],
          known: 1,
          invalid: 2,
          noRoom: 0
        }}
        onClose={() => {}}
      />
    </div>
  )
})
