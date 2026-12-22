/** AeroFortress quick capture: a system-wide shortcut opens a capture line in Aero. */
export const AERO_QUICK_CAPTURE_ACCELERATOR = 'CommandOrControl+Shift+K'
export const AERO_QUICK_CAPTURE_BOARD = 'Inbox'
const TITLE_MAX = 140

export type AeroQuickCaptureState = {
  enabled: boolean
  /** False when the OS or another app holds the shortcut. */
  registered: boolean
  /** Linux Wayland gives apps no system-wide shortcuts. */
  unsupported?: true
}

export type AeroQuickCaptureApi = {
  get: () => Promise<AeroQuickCaptureState>
  setEnabled: (enabled: boolean) => Promise<AeroQuickCaptureState>
  /** True once if the shortcut fired since the dialog last looked, e.g. while the window was loading. */
  takePending: () => Promise<boolean>
  onOpen: (callback: () => void) => () => void
}

/** The card title is the first line (AF `inbox_add`); the full text goes to the description when it adds anything. */
export function aeroQuickCaptureCard(text: string): { title: string; desc?: string } | null {
  const trimmed = text.trim()
  if (!trimmed) {
    return null
  }
  const firstLine = trimmed.split(/\r?\n/, 1)[0].trim()
  const title = firstLine.length > TITLE_MAX ? `${firstLine.slice(0, TITLE_MAX - 1)}…` : firstLine
  return title === trimmed ? { title } : { title, desc: trimmed }
}
