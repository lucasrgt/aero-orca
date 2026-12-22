import { copyFile, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { runAeroAutopilotContainedProcess } from '../../main/aero/autopilot/aero-autopilot-process'
import { resolveCliCommandAsync } from '../../shared/shell/command-resolution/node-cli-command-async-resolution'
import {
  resolveAeroNyaJudgeSetup,
  substituteAeroNyaJudgeArgs,
  type AeroNyaJudgeSetup
} from '../../shared/aero/aero-nya-judge-command'
import { CLAUDE_FILE_MENTIONS_OFF } from '../../shared/aero/aero-claude-file-mentions'
import type { AeroNyaJudgeConfig } from '../../shared/aero/aero-nya'

/** One question to a judge CLI: the prompt goes in, its whole stdout comes back. */
export type AeroJudge = (prompt: string) => Promise<string>
export type AeroJudgeExecutionOptions = { signal?: AbortSignal; env?: NodeJS.ProcessEnv }

/** A judge that ended with an error, with what it printed: Claude reports its cost there. */
export class AeroJudgeExitError extends Error {
  constructor(
    message: string,
    readonly stdout: string
  ) {
    super(message)
  }
}

const JUDGE_MAX_OUTPUT_BYTES = 16 * 1024 * 1024

async function copyCodexCredentials(destination: string): Promise<void> {
  const source = join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'auth.json')
  if ((await stat(source).catch(() => null))?.isFile()) {
    await copyFile(source, join(destination, 'auth.json'))
  }
}

/**
 * One judge run: a throwaway working directory (the judge sees no repo file), the prompt on stdin,
 * the arguments as an array and never through a shell. A non-zero exit or a timeout is an error.
 */
async function runAeroJudgeProcess(
  setup: AeroNyaJudgeSetup,
  timeoutSeconds: number,
  schema: Record<string, unknown>,
  prompt: string,
  options: AeroJudgeExecutionOptions
): Promise<string> {
  options.signal?.throwIfAborted()
  const scratch = await mkdtemp(join(tmpdir(), 'aero-judge-'))
  const working = await mkdtemp(join(tmpdir(), 'aero-judge-cwd-'))
  try {
    const schemaPath = join(scratch, 'schema.json')
    const schemaJson = JSON.stringify(schema)
    await writeFile(schemaPath, schemaJson, 'utf8')
    const [program, ...args] = substituteAeroNyaJudgeArgs(setup.command, schemaPath, schemaJson)
    const env: NodeJS.ProcessEnv = {
      ...(options.env ?? process.env),
      [CLAUDE_FILE_MENTIONS_OFF]: '1'
    }
    if (setup.isolateHome) {
      await copyCodexCredentials(working)
      env.CODEX_HOME = working
    }
    const execute = options.signal ? runAeroAutopilotContainedProcess : runProcess
    const result = await execute({
      signal: options.signal,
      program: await resolveCliCommandAsync(program),
      args,
      cwd: working,
      env,
      input: prompt,
      timeoutMs: timeoutSeconds * 1000,
      maxOutputBytes: JUDGE_MAX_OUTPUT_BYTES
    })
    if (result.timedOut) {
      throw new Error(`judge timed out after ${timeoutSeconds} seconds`)
    }
    if (result.code !== 0) {
      const exit = result.code === null ? `signal ${result.signal}` : `code ${result.code}`
      throw new AeroJudgeExitError(
        `judge exited with ${exit}: ${result.stderr.trim()}`,
        result.stdout
      )
    }
    if (result.outputTruncated) {
      throw new Error('judge output exceeded the size limit')
    }
    return result.stdout
  } finally {
    await rm(scratch, { recursive: true, force: true })
    await rm(working, { recursive: true, force: true })
  }
}

/**
 * A judge for one kind of question (`schema` is the JSON its answer must match), run with the
 * built-in CLI the config names or the config's own command. Shared by the NYA recurrence audit and
 * the Kanban readiness triage.
 */
export function createAeroJudge(
  config: AeroNyaJudgeConfig,
  timeoutSeconds: number,
  schema: Record<string, unknown>,
  options: AeroJudgeExecutionOptions = {}
): AeroJudge {
  const setup = resolveAeroNyaJudgeSetup(config)
  if (setup.externalOnly && process.env.CODEX_SANDBOX_NETWORK_DISABLED === '1') {
    throw new Error(
      'the built-in Codex judge cannot run inside a network-disabled agent sandbox; delegate it to the host, MCP server, or CI'
    )
  }
  return (prompt) => runAeroJudgeProcess(setup, timeoutSeconds, schema, prompt, options)
}
