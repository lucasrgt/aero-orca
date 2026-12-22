import {
  AeroRadarSettingsInput,
  defaultAeroRadarSettings,
  isAeroRadarActive,
  settleAeroRadarSwitch,
  type AeroRadarSettings
} from '../../../shared/aero/radar/aero-radar-settings'
import { loadAeroRadarSettings, saveAeroRadarSettings } from './aero-radar-store'

/**
 * What the Radar may do in this app session. The settings file is read once: anything in it but the
 * defaults waits for the owner's Resume, and what is written to the file later is never read.
 */
export class AeroRadarPermission {
  damaged = false
  private current = defaultAeroRadarSettings()
  /** The owner has seen the settings, or there was nothing to see. */
  private reviewed = false
  /** Turned off with weekly windows left. */
  private windowsPaused = false
  private loading: Promise<void> | undefined

  constructor(
    private readonly dataDirectory: string,
    private readonly now: () => Date,
    /** Called as soon as this session obeys a change, before it is written. */
    private readonly onChange: () => void
  ) {}

  load(): Promise<void> {
    this.loading ??= loadAeroRadarSettings(this.dataDirectory).then((saved) => {
      this.current = settleAeroRadarSwitch(saved.settings, this.now())
      this.damaged = saved.damaged
      this.reviewed = JSON.stringify(saved.settings) === JSON.stringify(defaultAeroRadarSettings())
    })
    return this.loading
  }

  get settings(): AeroRadarSettings {
    return settleAeroRadarSwitch(this.current, this.now())
  }

  /** What waits for Resume: every round, or only the weekly windows. */
  get waitsForResume(): 'settings' | 'windows' | null {
    return this.reviewed ? (this.windowsPaused ? 'windows' : null) : 'settings'
  }

  /** Whether the owner asked for scheduled rounds, now or in a weekly window. */
  schedulesWork(): boolean {
    const { active, windows } = this.settings
    return this.waitsForResume === null && (active || windows.length > 0)
  }

  isOn(): boolean {
    return this.waitsForResume === null && isAeroRadarActive(this.settings, this.now())
  }

  /** The switch keeps its state, which a form opened earlier may not know. */
  async save(given: unknown): Promise<void> {
    await this.load()
    await this.persist({
      ...AeroRadarSettingsInput.parse(given),
      active: this.settings.active
    })
  }

  /** Off also pauses the weekly windows until the owner resumes them. */
  async setActive(active: boolean): Promise<void> {
    await this.load()
    if (active && !this.reviewed) {
      throw new Error('Resume Radar before you turn it on')
    }
    const { settings } = this
    const until = settings.active_until
    const past = until !== '' && !(Date.parse(until) > this.now().getTime())
    this.windowsPaused = !active && settings.windows.length > 0
    await this.persist({ ...settings, active, active_until: past ? '' : until })
  }

  async resume(): Promise<void> {
    await this.load()
    this.reviewed = true
    this.windowsPaused = false
    this.onChange()
  }

  private async persist(settings: AeroRadarSettings): Promise<void> {
    this.current = settleAeroRadarSwitch(settings, this.now())
    this.onChange()
    await saveAeroRadarSettings(this.dataDirectory, this.current, this.damaged)
    this.damaged = false
  }
}
