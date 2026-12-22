/** Work held back by a budget or a stop, not a failure. Apart from the runtime, which the CLI cannot load. */
export class AeroAutonomyPause extends Error {
  constructor(
    readonly state: 'credit-paused' | 'global-stop' | 'stopped',
    reason: string
  ) {
    super(reason)
  }
}
