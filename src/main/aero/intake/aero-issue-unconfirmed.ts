import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** `gh` is ended after 120 s; one that outlived its app is given as long, then GitHub a minute to show the issue. */
const SENDING_MS = 180_000
const FAILED_MS = 60_000

/**
 * Until when a request for an issue may still land without anyone knowing. It lives beside the issue's
 * lock, which its caller holds, so another app process and a restarted one wait as well.
 */
export function aeroUnconfirmedIssue(directory: string, reference: string, now: () => number) {
  const path = join(directory, `issue-${reference}.unconfirmed`)
  const waitUntil = (until: number) => writeFile(path, String(until))
  return {
    sending: () => waitUntil(now() + SENDING_MS),
    failed: () => waitUntil(now() + FAILED_MS),
    settled: () => rm(path, { force: true }),
    mayLand: async (): Promise<boolean> => {
      const text = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          return null
        }
        throw error
      })
      if (text === null) {
        return false
      }
      const until = /^\d+$/.test(text) ? Number(text) : Infinity
      if (until - now() > SENDING_MS) {
        // Damaged, or the clock was set back: a whole wait from now, not one without an end.
        await waitUntil(now() + SENDING_MS)
        return true
      }
      return now() < until
    }
  }
}
