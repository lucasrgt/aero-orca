/** AeroFortress's Claude Desktop link: Aero Orca's knowledge server, registered in Claude Desktop's own config. */
export type AeroClaudeDesktopState = {
  /** Claude Desktop has a config folder on this computer. */
  installed: boolean
  linked: boolean
  /** The project the linked server answers for. */
  projectPath: string | null
  /** False when the entry starts another build or profile than this one, so connecting again refreshes it. */
  current: boolean
  /** A config file that is not readable JSON; it is never written. */
  malformedFile?: string
}

export type AeroClaudeDesktopFailure = 'not-installed' | 'no-launcher' | 'malformed' | 'busy'

export type AeroClaudeDesktopResult = {
  state: AeroClaudeDesktopState
  failure?: AeroClaudeDesktopFailure
}

export type AeroClaudeDesktopApi = {
  get: () => Promise<AeroClaudeDesktopState>
  link: (projectPath: string) => Promise<AeroClaudeDesktopResult>
  unlink: () => Promise<AeroClaudeDesktopResult>
}
