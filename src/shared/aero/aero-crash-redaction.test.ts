import { describe, expect, it } from 'vitest'
import { redactAeroCrashText } from './aero-crash-redaction'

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

  it('keeps its markers for a user named like one', () => {
    const text = 'C:\\Users\\path\\a.ts for path at a@b.com, password: x, on redacted'
    const identity = { homeDirectory: 'C:\\Users\\path', usernames: ['path'], hostname: 'redacted' }
    expect(redactAeroCrashText(text, identity)).toBe(
      '[redacted-path] for [redacted-user] at [redacted-email], password=[redacted], on [redacted-host]'
    )
  })

  const maria = {
    homeDirectory: 'C:\\Users\\Maria Silva',
    usernames: ['Maria Silva'],
    hostname: 'PC-7'
  }
  it.each([
    [
      'open C:\\Users\\Maria Silva\\Clientes\\Banco Azul\\contrato.ts failed',
      'open [redacted-path] failed'
    ],
    ['cwd D:\\Clientes\\Banco Azul not found', 'cwd [redacted-path] not found'],
    // Stored by a version that let upstream cut the path at its first space.
    [
      'open [redacted-path] Silva\\Clientes\\Banco Azul\\contrato.ts failed',
      'open [redacted-path] failed'
    ],
    ['cwd [redacted-path] Azul not found', 'cwd [redacted-path] not found'],
    ['a call from Silva, for Maria', 'a call from [redacted-user], for [redacted-user]'],
    ['[redacted-path] TypeError: x is undefined', '[redacted-path] TypeError: x is undefined']
  ])('leaves nothing of a path with spaces: %s', (text, expected) => {
    expect(redactAeroCrashText(text, maria)).toBe(expected)
  })

  it.each([
    ['GET https://bob:s3cr3t!x@host.example/a', 'GET https://[redacted-credential]@host.example/a'],
    ['wss://bob:p$a~b#c@d@host.example', 'wss://[redacted-credential]@host.example'],
    ['proxy bob:s3cr3t!x@host.example', 'proxy [redacted-credential]@host.example'],
    ['pwd=hunter!2 next', 'pwd=[redacted] next'],
    ['DB_PASSWD: "two words" next', 'DB_PASSWD=[redacted] next'],
    ['Cookie: sid=abc; theme=dark\nnext', 'Cookie=[redacted]\nnext'],
    ['{"cookie":"sid=abc; b=c","x":1}', '{"cookie=[redacted],"x":1}'],
    [`key ${'0a1b2c3d4e'.repeat(4)} end`, 'key [redacted-secret] end']
  ])('redacts credentials whatever they hold: %s', (text, expected) => {
    expect(redactAeroCrashText(text, posix)).toBe(expected)
  })
})
