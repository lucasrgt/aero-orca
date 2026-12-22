import { describe, expect, it } from 'vitest'
import { aeroCuratorPrompt } from './aero-curator-prompt'
import { fitAeroCuratorText, redactAeroCuratorText } from './aero-curator-text'
import { makeAeroItem, TEST_NOW } from './aero-knowledge-test-items'

// Every secret here is invented.
const WORD = 'Zx9!Quimera'

describe('what the curator sends', () => {
  it.each([
    [`senha: ${WORD}`],
    [`Senha = "${WORD} extra"`],
    [`{"dbPassword":"${WORD}","port":1}`],
    [`dbPassword: ${WORD},x`],
    [`the password is ${WORD}.`],
    [`The password for the staging db is now ${WORD}`],
    [`a senha do banco é ${WORD}`],
    [`a senha foi trocada para ${WORD}`],
    [`login ana / senha ${WORD}`],
    [`postgres://app:${WORD}@db.local/main`],
    [`postgres://app:p@ss/${WORD}@db.local/main`],
    [`mongodb+srv://${WORD}@cluster.local`],
    [`postgres://app:${WORD}`],
    [`app:${WORD}@db.local`],
    [`APP_USR-1234567890123456-010203-Quimera0aabbccddeeff-99887766`],
    [`TEST-1234567890123456-010203-Quimera0aabbccddeeff-99887766`]
  ])('hides the secret in %s', (text) => {
    const redacted = redactAeroCuratorText(`Before. ${text}\nAfter it.`)
    expect(redacted).not.toContain('Quimera')
    expect(redacted).toMatch(/^Before\. [^]*After it\.$/)
  })

  it.each([
    ['The token is cached for 5 minutes.'],
    ['The token is 5 minutes old and the secret is read-only.'],
    ['A senha é trocada pelo dono; o token é opaco.'],
    ['The password is required on every login.'],
    ['A senha é obrigatória no cadastro.'],
    ['Listens on http://localhost:5173/app and https://example.com/@user.'],
    ['Token refresh is handled by the worker; tokens: see docs/auth.md'],
    ['TEST-only helpers live in tests/tools.']
  ])('leaves %s as written', (text) => {
    expect(redactAeroCuratorText(text)).toBe(text)
  })

  it('never cuts a secret in half before looking for it', () => {
    const url = `postgres://app:${WORD.repeat(3)}@db.local/main`
    for (let before = 0; before < 110; before += 1) {
      const body = `${'x'.repeat(before)} ${url}`
      const prompt = aeroCuratorPrompt({
        exchange: { user: '', answer: '' },
        pool: { items: [makeAeroItem({ id: 'note-1', body })], editable: new Set() },
        debt: null,
        waiting: [],
        now: TEST_NOW
      })
      expect(prompt).not.toContain('Quim')
    }
    const filler = 'word '.repeat(30_000)
    for (let at = 0; at < 60; at += 1) {
      const text = `${'x'.repeat(at)} ${url} ${filler}${url} ${'y'.repeat(at)}`
      expect(fitAeroCuratorText(text, 40, 40)).not.toContain('Quim')
    }
  })

  it('looks further when a removed key brings the cut end of a text into view', () => {
    const key = `-----BEGIN PRIVATE KEY-----\n${'QUJD\n'.repeat(8000)}-----END PRIVATE KEY-----`
    const text = `${key}\n${'a '.repeat(500)}end`
    expect(fitAeroCuratorText(text, 100, 5000)).not.toContain('QUJD')
  })
})
