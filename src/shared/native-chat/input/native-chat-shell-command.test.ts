import { describe, expect, it } from 'vitest'
import { nativeChatShellCommand } from './native-chat-shell-command'

describe('nativeChatShellCommand', () => {
  it('reads the command after a leading !', () => {
    expect(nativeChatShellCommand('!pwd')).toBe('pwd')
    expect(nativeChatShellCommand('! secrets status')).toBe('secrets status')
    expect(nativeChatShellCommand('  !git status  ')).toBe('git status')
  })

  it('never runs pasted text: a Markdown image or more than one line', () => {
    expect(nativeChatShellCommand('![build](https://example.com/b.svg)')).toBeNull()
    expect(nativeChatShellCommand('!echo a\necho b')).toBeNull()
    expect(nativeChatShellCommand('!echo a\recho b')).toBeNull()
  })

  it('ignores drafts that are not a ! command', () => {
    expect(nativeChatShellCommand('run pwd')).toBeNull()
    expect(nativeChatShellCommand('/model')).toBeNull()
    expect(nativeChatShellCommand('say !pwd')).toBeNull()
    expect(nativeChatShellCommand('!')).toBeNull()
    expect(nativeChatShellCommand('!   ')).toBeNull()
  })
})
