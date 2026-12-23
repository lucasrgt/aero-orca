import { generateKeyPairSync } from 'node:crypto'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { TelegramBotApiClient } from '../../telegram/telegram-bot-api'
import { deliverTelegramAnswer } from '../../telegram/telegram-bridge-delivery'
import { markdownToTelegramHtml } from '../../telegram/telegram-format'
import { TelegramStateStore } from '../../telegram/telegram-state-store'
import { aeroUserDataPath } from '../data-store/aero-data-store-file'
import { redactTelegramMarkdown } from './aero-telegram-redaction'

const KEY = generateKeyPairSync('rsa', { modulusLength: 4096 }).privateKey.export({
  type: 'pkcs8',
  format: 'pem'
})
const PEM = String(KEY).trim()
const LINES = PEM.split('\n')
const BODY = LINES.slice(1, -1)
const GITHUB = ['ghp', 'aB3'.repeat(12)].join('_')
const OPENAI = ['sk', 'proj', 'aB3x'.repeat(12)].join('-')

test('ordinary replies stay exactly as written', () => {
  for (const text of [
    'Send the bearer token in the Authorization header.',
    'Use bearer authentication-for-every-request-you-make here.',
    'Open https://github.com/o/r/tree/task-implement-the-new-login-feature-for-mobile',
    'See branch sk-implement-the-new-login-feature-for-mobile',
    'A file with -----BEGIN PRIVATE KEY----- is refused. Then the import goes on.',
    'It sits between -----BEGIN PRIVATE KEY----- and -----END PRIVATE KEY-----, so look there.',
    '-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\nThat is the shape.',
    '[me@example.com](https://example.com)',
    'Mail [the team](https://example.com),me@example.com or <a href="https://example.com">me@example.com</a>',
    'Pull docker://alpine:3.18@sha256:0f1e0f1e0f1e',
    'Read sk-2024-roadmap-for-the-new-mobile-onboarding-flow and postgres://localhost:5432/app',
    'Run it on http://localhost:3000/ and write to me@example.com'
  ]) {
    expect(redactTelegramMarkdown(text)).toBe(text)
  }
  expect(
    markdownToTelegramHtml(redactTelegramMarkdown('[me@example.com](https://example.com)'))
  ).toBe('<a href="https://example.com">me@example.com</a>')
})

test('credentials go, and the words around them stay', () => {
  const token = 'aB3dE6gH9jK2mN5pQ8sT'
  const cases: [string, string][] = [
    [`Bearer ${token}`, 'Bearer REDACTED-bearer-token'],
    [
      `curl -H "Authorization: Bearer ${'0f1e'.repeat(8)}" x`,
      'curl -H "Authorization: Bearer REDACTED-bearer-token" x'
    ],
    [`use \`${GITHUB}\` now`, 'use `REDACTED-github-token` now'],
    [`[link](https://x.dev/?key=${OPENAI})`, '[link](https://x.dev/?key=REDACTED-openai-key)'],
    [
      'git clone https://ada:hunter2@example.com/r.git',
      'git clone https://REDACTED-login@example.com/r.git'
    ],
    [`key sk-${'a1b2'.repeat(10)}.`, 'key REDACTED-openai-key.'],
    [['sk', 'live', '4eC39HqLyjWDarjtT1zdp7dc'].join('_'), 'REDACTED-stripe-key'],
    [`npm_${'a1B2'.repeat(9)}`, 'REDACTED-npm-token'],
    [`12345678:AA${'x1Y'.repeat(11)}`, 'REDACTED-telegram-token'],
    [
      `https://api.telegram.org/bot12345678:AA${'x1Y'.repeat(11)}/getMe`,
      'https://api.telegram.org/botREDACTED-telegram-token/getMe'
    ],
    ['postgres://app:hunter2@db:5432/x', 'postgres://REDACTED-login@db:5432/x'],
    [`https://${GITHUB}@github.com/o/r`, 'https://REDACTED-login@github.com/o/r']
  ]
  for (const [text, expected] of cases) {
    // A token before `@` is taken by its own kind first.
    expect(redactTelegramMarkdown(text).replace('REDACTED-github-token@', 'REDACTED-login@')).toBe(
      expected
    )
  }
})

test('a private key goes whole, whatever is around it and however the reply is split', async () => {
  const leaks = (text: string) => BODY.filter((line) => text.includes(line))
  const unclosed = LINES.slice(0, -1).join('\n')
  const shapes = [
    PEM,
    unclosed,
    `\`\`\`\n${unclosed}\n\`\`\``,
    JSON.stringify({ key: PEM }),
    JSON.stringify({ key: unclosed }),
    LINES.map((line) => `> ${line}`).join('\n'),
    LINES.map((line) => `+${line}`).join('\n'),
    ...[': ', ' | ', '\t', '→'].map((mark) =>
      LINES.map((line, index) => `    ${index + 1}${mark}${line}`).join('\n')
    ),
    LINES.slice(0, -1)
      .map((line, index) => `keys/dev.pem:${index + 1}:${line}`)
      .join('\n'),
    LINES.map((line) => `**${line}**`).join('\n'),
    LINES.map((line) => `§ ${line}`).join('\n'),
    PEM.replaceAll('\n', '\r\n')
  ]
  for (const shape of shapes) {
    const out = redactTelegramMarkdown(`Before.\n${shape}\n\nAfter it, all goes on.`)
    expect(leaks(out)).toEqual([])
    expect(out).toContain('Before.\n')
    expect(out).toContain('REDACTED-private-key')
    expect(out).toContain('After it, all goes on.')
  }
  const reply = `${'word '.repeat(600)}\n\n${PEM}\n\nDone.`
  const sent: string[] = []
  const client = new TelegramBotApiClient({
    token: 'test',
    fetchFn: async (_url, init) => {
      sent.push(String(init?.body))
      return Response.json({ ok: true, result: { message_id: sent.length } })
    }
  })
  await deliverTelegramAnswer({
    client,
    stateStore: new TelegramStateStore(join(aeroUserDataPath(), 'telegram-state.json')),
    externalId: 'chat',
    target: { telegramBotId: '1', chatId: 7, kind: 'dm' },
    markdown: reply,
    botName: 'Wren'
  })
  expect(sent.length).toBeGreaterThan(0)
  expect(leaks(sent.join('\n'))).toEqual([])
  expect(sent.join('\n')).toContain('REDACTED-private-key')
})
