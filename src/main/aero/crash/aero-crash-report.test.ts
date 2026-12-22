import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { CrashReportStore } from '../../crash-reporting/reports/crash-report-store'
import { redactAeroCrashDetails } from './aero-crash-identity'
import { previewAeroCrash, shownAeroCrashIssue } from './aero-crash-report'

vi.mock('electron', () => ({ app: { getVersion: () => '1.0.0', getPath: () => '' } }))

const secretPath = 'D:\\Clientes\\Banco Azul\\contrato.ts'
const leaks = /Clientes|Banco|Azul|contrato/

it('stores and shows nothing of a path with spaces, and opens exactly what it showed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aero-crash-'))
  try {
    const store = new CrashReportStore(join(root, 'crash-reports.json'))
    const report = await store.record({
      source: 'renderer',
      processType: 'renderer',
      reason: 'crashed',
      exitCode: 1,
      platform: 'win32',
      osRelease: '10',
      arch: 'x64',
      appVersion: '1.0.0',
      electronVersion: '1',
      chromeVersion: '1',
      details: { errorMessage: `open ${secretPath} failed` },
      breadcrumbs: [
        { createdAt: '2026-01-01T00:00:00Z', name: `read ${secretPath}`, data: { at: secretPath } }
      ]
    })
    await store.attachDetails(report.id, { late: `write ${secretPath} failed` })
    expect(await readFile(join(root, 'crash-reports.json'), 'utf8')).not.toMatch(leaks)

    const preview = await previewAeroCrash(store, {
      reportId: report.id,
      notes: `I had ${secretPath} open`
    })
    expect(preview.text).toContain('open [redacted-path]')
    expect(preview.text).toContain('I had [redacted-path]')
    expect(preview.text).not.toMatch(leaks)

    const issue = shownAeroCrashIssue(preview.id)
    expect(issue.reportId).toBe(report.id)
    expect(new URL(issue.url).searchParams.get('body')).toContain(preview.text.slice(0, 200))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('keeps no half of a token where a long value is cut', () => {
  const token = `ghp_${'a1'.repeat(15)}`
  const { stack } = redactAeroCrashDetails({ stack: `${'x '.repeat(7_990)}${token} end` })
  expect(stack).toMatch(/x\.\.\.$/)
})
