import {
  AeroRadarSettingsInput,
  defaultAeroRadarSettings,
  isAeroRadarActive
} from '../../../shared/aero/radar/aero-radar-settings'
import { loadAeroRadarSettings, saveAeroRadarSettings } from './aero-radar-store'

/**
 * What the Radar may do in this app session. The settings file is read once: a switch or window saved
 * in it waits for the owner's Resume, and what is written to the file later is never read.
 */
export class AeroRadarPermission {
  settings = defaultAeroRadarSettings()
  damaged = false
  armed = false
  private loading: Promise<void> | undefined

  constructor(
    private readonly dataDirectory: string,
    private readonly now: () => Date,
    /** Called as soon as this session obeys a change, before it is written. */
    private readonly onChange: () => void
  ) {}

  load(): Promise<void> {
    this.loading ??= loadAeroRadarSettings(this.dataDirectory).then((saved) => {
      this.settings = saved.settings
      this.damaged = saved.damaged
      this.armed = !this.proposesWork()
    })
    return this.loading
  }

  /** Whether the settings ask for scheduled rounds, now or in a weekly window. */
  proposesWork(): boolean {
    return (
      this.settings.windows.length > 0 ||
      isAeroRadarActive({ ...this.settings, windows: [] }, this.now())
    )
  }

  isOn(): boolean {
    return this.armed && isAeroRadarActive(this.settings, this.now())
  }

  /** The switch keeps its state, which a form opened earlier may not know. */
  async save(given: unknown): Promise<void> {
    await this.load()
    this.settings = { ...AeroRadarSettingsInput.parse(given), active: this.settings.active }
    await this.persist()
  }

  /** Off also pauses the weekly windows until the owner resumes them. */
  async setActive(active: boolean): Promise<void> {
    await this.load()
    const until = this.settings.active_until
    const past = until !== '' && !(Date.parse(until) > this.now().getTime())
    this.armed = active || this.settings.windows.length === 0
    this.settings = { ...this.settings, active, active_until: past ? '' : until }
    await this.persist()
  }

  async resume(): Promise<void> {
    await this.load()
    this.armed = true
    this.onChange()
  }

  private async persist(): Promise<void> {
    this.onChange()
    await saveAeroRadarSettings(this.dataDirectory, this.settings, this.damaged)
    this.damaged = false
  }
}
