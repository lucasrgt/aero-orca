import { describe, expect, it } from 'vitest'
import { aeroCrashIssueLink } from './aero-crash-issue'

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
