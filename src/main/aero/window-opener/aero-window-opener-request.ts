import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { resolveCliCommandAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { AeroOpenerRefusedError } from './aero-window-opener'
import { runAeroAutopilotContainedProcess } from '../autopilot/aero-autopilot-process'

const Reply = lazyZodSchema(() =>
  z.object({
    is_error: z.boolean(),
    result: z.string().optional(),
    total_cost_usd: z.number().finite().nonnegative().optional().catch(undefined)
  })
)

/** window_scheduler.rs `PING_PROMPT`: one turn on the smallest model, without tools, hooks or MCP. */
export async function sendAeroOpenerRequest(
  env: NodeJS.ProcessEnv,
  spent: (usd: number) => Promise<void>
): Promise<void> {
  const program = await resolveCliCommandAsync('claude').catch((error: unknown) => {
    throw new AeroOpenerRefusedError(error instanceof Error ? error.message : String(error))
  })
  const cwd = await mkdtemp(join(tmpdir(), 'aero-window-opener-'))
  try {
    const result = await runAeroAutopilotContainedProcess({
      program,
      args: [
        '-p',
        '--output-format',
        'json',
        '--model',
        'haiku',
        '--effort',
        'low',
        '--tools',
        '',
        '--no-session-persistence',
        '--setting-sources',
        '',
        '--strict-mcp-config'
      ],
      cwd,
      env: { ...env, ORCA_BACKGROUND_LAUNCH: '1' },
      input: 'Reply with exactly: ok',
      timeoutMs: 150_000,
      maxOutputBytes: 1024 * 1024,
      killOnOutputLimit: true,
      terminationBarrier: 'wait-for-posix-group'
    })
    if (result.timedOut) {
      throw new Error('Claude did not answer in time')
    }
    let output: unknown
    try {
      output = JSON.parse(result.stdout)
    } catch {
      output = null
    }
    const reply = Reply.safeParse(output)
    if (reply.success && reply.data.total_cost_usd) {
      await spent(reply.data.total_cost_usd)
    }
    if (reply.success && reply.data.is_error) {
      throw new AeroOpenerRefusedError(
        reply.data.result?.trim().slice(-300) || 'Claude refused the request'
      )
    }
    if (result.code !== 0 || !reply.success) {
      throw new Error(result.stderr.trim().slice(-300) || 'Claude returned no result')
    }
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {})
  }
}
