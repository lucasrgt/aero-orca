const SHELL_COMMAND_PREFIX = '!'

/**
 * The shell command a `!` draft asks to run, as Claude Code's terminal bash mode reads it, or null
 * for any other draft. Structured chats have no TUI to run it, so Orca runs it in a terminal.
 * Pasted text can start with `!` too, so a Markdown image or more than one line stays a message.
 */
export function nativeChatShellCommand(draft: string): string | null {
  const trimmed = draft.trim()
  if (!trimmed.startsWith(SHELL_COMMAND_PREFIX) || /^!\[|[\r\n]/.test(trimmed)) {
    return null
  }
  const command = trimmed.slice(SHELL_COMMAND_PREFIX.length).trim()
  return command === '' ? null : command
}
