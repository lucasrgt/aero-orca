import { describe, expect, it } from 'vitest'
import { aeroCrashIssueLink, redactAeroCrashText } from './aero-crash-issue'

const windows = {
  homeDirectory: 'C:\\Users\\Jane Doe',
  usernames: ['jane.doe'],
  hostname: 'JANE-LAPTOP'
}
const posix = { homeDirectory: '/data/people/jane', usernames: ['jane'], hostname: 'studio.local' }

describe('redactAeroCrashText', () => {
  it.each([
    ['at run (C:\\Users\\Jane Doe\\My Repo\\src\\app.ts:10:5)', 'at run ([redacted-path]:10:5)'],
    ['open "C:\\\\Users\\\\Jane Doe\\\\My Repo\\\\a.ts" failed', 'open "[redacted-path]" failed'],
    ['c:/users/jane doe/repo/x.ts threw', '[redacted-path] threw'],
    ['read D:\\Client Work\\Acme Plan.docx failed', 'read [redacted-path] failed'],
    ['from \\\\fileserver\\Team Share\\jane\\x.log now', 'from [redacted-path] now'],
    ['load file:///C:/Users/Jane%20Doe/x.js', 'load [redacted-path]'],
    ['user jane.doe on jane-laptop', 'user [redacted-user] on [redacted-host]'],
    ['profile Jane Doe, or Jane%20Doe', 'profile [redacted-user], or [redacted-user]']
  ])('redacts on Windows: %s', (text, expected) => {
    expect(redactAeroCrashText(text, windows)).toBe(expected)
  })

  it.each([
    ['at run (/data/people/jane/my repo/app.ts:3:1)', 'at run ([redacted-path]:3:1)'],
    ['open /Users/Ana Lima/Documents/a.ts', 'open [redacted-path]'],
    ['open ~/work/secret-client/a.ts', 'open [redacted-path]'],
    ['branch jane/fix on studio', 'branch [redacted-user]/fix on [redacted-host]']
  ])('redacts on macOS and Linux: %s', (text, expected) => {
    expect(redactAeroCrashText(text, posix)).toBe(expected)
  })

  it.each([
    ['mail jane+x@example.co.uk now', 'mail [redacted-email] now'],
    [`key ${'sk-'}${'a1'.repeat(15)}`, 'key [redacted-secret]'],
    [`${'ghp_'}${'a1'.repeat(15)}`, '[redacted-secret]'],
    ['API_TOKEN=hunter2 next', 'API_TOKEN=[redacted] next'],
    [`jwt eyJ${'a1'.repeat(8)}.${'b2'.repeat(8)}.${'c3'.repeat(8)}`, 'jwt [redacted-secret]'],
    [`opaque ${'aB3'.repeat(12)}`, 'opaque [redacted-secret]']
  ])('redacts emails and tokens: %s', (text, expected) => {
    expect(redactAeroCrashText(text, posix)).toBe(expected)
  })

  it('keeps what a maintainer needs', () => {
    const text = [
      'Report ID: 4f7f1f86-52b2-4c67-9d2b-0b1f8a9c1234',
      'Process: renderer',
      'Exit code: -1073741819 (0xC0000005)',
      'TypeError: x is not a function'
    ].join('\n')
    expect(redactAeroCrashText(text, windows)).toBe(text)
  })

  it('changes nothing on a second pass, even for a user named like a marker', () => {
    const text = 'C:\\Users\\path\\a.ts for path at a@b.com, password: x, on redacted'
    const identity = { homeDirectory: 'C:\\Users\\path', usernames: ['path'], hostname: 'redacted' }
    const once = redactAeroCrashText(text, identity)
    expect(once).toBe(
      '[redacted-path] for [redacted-user] at [redacted-email], password=[redacted], on [redacted-host]'
    )
    expect(redactAeroCrashText(once, identity)).toBe(once)
  })
})

describe('aeroCrashIssueLink', () => {
  it('prefills only the fork’s own repository', () => {
    const { url, shortened } = aeroCrashIssueLink('Crash & burn', 'a=1&b=2 #x ``` @someone', 2000)
    const parsed = new URL(url)
    expect(parsed.origin + parsed.pathname).toBe('https://github.com/lucasrgt/aero-orca/issues/new')
    expect([...parsed.searchParams]).toEqual([
      ['title', 'Crash & burn'],
      ['body', "```text\na=1&b=2 #x ''' @someone\n```"]
    ])
    expect(shortened).toBe(false)
  })

  it('stays within the limit whatever the text encodes to', () => {
    const { url, shortened } = aeroCrashIssueLink(
      'Título',
      `início ${'ção 🚀\n'.repeat(4000)}`,
      2000
    )
    expect(url.length).toBeLessThanOrEqual(2000)
    expect(url.length).toBeGreaterThan(1900)
    expect(shortened).toBe(true)
    expect(new URL(url).searchParams.get('body')).toMatch(
      /^```text\ninício ção 🚀\n[^]*\n```\n\nShort/
    )
  })
})
