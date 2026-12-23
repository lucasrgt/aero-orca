import { useState } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import { AeroRadarFindings } from './AeroRadarFindings'
import { AeroRadarFindingView } from './AeroRadarFindingView'
import { AeroRadarImport } from './AeroRadarImport'
import { AeroRadarReports } from './AeroRadarReports'
import { AeroRadarSettingsForm } from './AeroRadarSettingsForm'
import { AeroRadarStatus } from './AeroRadarStatus'
import { useAeroRadar } from './use-aero-radar'

const PANE = 'flex min-h-0 flex-1 flex-col overflow-hidden'
const SCROLL = 'min-h-0 flex-1 space-y-4 overflow-y-auto p-3 scrollbar-sleek'

/** The Radar is the owner's, not a project's: it shows the same in every project. */
export function AeroRadarTab({ refreshRequest }: { refreshRequest: number }): React.JSX.Element {
  const t = useTranslate()
  const controls = useAeroRadar(refreshRequest)
  const [section, setSection] = useState('findings')
  const [trail, setTrail] = useState<string[]>([])
  const { state, error, version } = controls
  const card = state?.findings.find(({ id }) => id === trail.at(-1))
  if (state && card) {
    return (
      <AeroRadarFindingView
        key={card.id}
        card={card}
        parent={state.findings.find(({ id }) => id === card.parent)}
        deeper={state.findings.filter(({ parent }) => parent === card.id)}
        state={state}
        controls={controls}
        onBack={() => setTrail((current) => current.slice(0, -1))}
        onOpen={(id) => setTrail((current) => [...current, id])}
      />
    )
  }
  const alerts = state
    ? [
        ...(state.treeError
          ? [
              t(
                'aero.radar.treeError',
                'The findings cannot be read, so nothing runs and the file is left as it is. {{value0}}',
                { value0: state.treeError }
              )
            ]
          : []),
        ...(state.settingsDamaged
          ? [
              t(
                'aero.radar.settingsDamaged',
                'The saved settings cannot be read, so Radar is off with the defaults. Saving keeps a copy of the damaged file.'
              )
            ]
          : []),
        ...(state.problem && !state.treeError
          ? [t('aero.radar.problem', 'Could not save: {{value0}}', { value0: state.problem })]
          : [])
      ]
    : []
  return (
    <Tabs value={section} onValueChange={setSection} className="min-h-0 flex-1 overflow-hidden">
      <div className="border-b border-border px-3 py-2">
        <TabsList size="sm" className="w-full">
          <TabsTrigger value="findings">{t('aero.radar.findings', 'Findings')}</TabsTrigger>
          <TabsTrigger value="settings">{t('aero.radar.settings', 'Settings')}</TabsTrigger>
          <TabsTrigger value="reports">{t('aero.radar.reports', 'Reports')}</TabsTrigger>
        </TabsList>
      </div>
      {[...(error ? [error] : []), ...alerts].map((message) => (
        <p
          key={message}
          role="alert"
          className="border-b border-border p-3 text-sm break-words text-destructive"
        >
          {message}
        </p>
      ))}
      {!state && !error && (
        <p role="status" className="p-3 text-sm text-muted-foreground">
          {t('aero.radar.loading', 'Loading Radar…')}
        </p>
      )}
      {state && (
        <>
          <TabsContent value="findings" className={PANE}>
            <div className={SCROLL}>
              <AeroRadarStatus state={state} controls={controls} />
              {!state.treeError && (
                <>
                  <div className="border-t border-border pt-3">
                    <AeroRadarFindings
                      findings={state.findings}
                      onOpen={(id) => setTrail((current) => [...current, id])}
                    />
                  </div>
                  <AeroRadarImport controls={controls} />
                </>
              )}
            </div>
          </TabsContent>
          <TabsContent value="settings" className={PANE}>
            <div className={SCROLL}>
              <AeroRadarSettingsForm settings={state.settings} controls={controls} />
            </div>
          </TabsContent>
          <TabsContent value="reports" className={PANE}>
            <div className={SCROLL}>
              <AeroRadarReports days={state.reports} version={version} />
            </div>
          </TabsContent>
        </>
      )}
    </Tabs>
  )
}
