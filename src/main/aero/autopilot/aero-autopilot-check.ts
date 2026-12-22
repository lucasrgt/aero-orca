import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { aeroCredentialFreeEnv } from './aero-autopilot-agent-env'
import { aeroAutopilotGitEnvironment } from './aero-autopilot-git'
import { runAeroAutopilotContainedProcess } from './aero-autopilot-process'

export type AeroAutopilotCheck = {
  name: string
  status: 'pass' | 'fail' | 'timeout'
  code: number | null
  tail: string
  /** Why the exit code proves nothing: the output was cut or the command was killed. */
  detail: string
}

/** The captured policy is the only source of shell code; binding records never supply commands. */
export async function runAeroAutopilotCheck(
  root: string,
  scratch: string,
  name: string,
  command: string,
  signal?: AbortSignal
): Promise<AeroAutopilotCheck & { output: string }> {
  const windows = process.platform === 'win32'
  const script = join(scratch, windows ? 'check.cmd' : 'check.sh')
  await writeFile(script, windows ? `@echo off\r\n${command}\r\n` : `${command}\n`, {
    flag: 'w',
    mode: 0o600
  })
  const result = await runAeroAutopilotContainedProcess({
    program: windows ? script : '/bin/sh',
    args: windows ? [] : [script],
    cwd: root,
    env: {
      ...(await aeroCredentialFreeEnv(aeroAutopilotGitEnvironment(), scratch)),
      ORCA_BACKGROUND_LAUNCH: '1'
    },
    timeoutMs: 20 * 60 * 1000,
    maxOutputBytes: 2 * 1024 * 1024,
    killOnOutputLimit: true,
    terminationBarrier: 'wait-for-posix-group',
    signal
  })
  const output = `${result.stdout}\n${result.stderr}`
  const detail = result.outputTruncated
    ? 'its output was cut, so the result is incomplete'
    : !result.timedOut && (result.code === null || result.code > 128)
      ? 'it was killed before it finished'
      : ''
  return {
    name,
    status: result.timedOut
      ? 'timeout'
      : result.code === 0 && !detail && !signal?.aborted
        ? 'pass'
        : 'fail',
    code: result.code,
    tail: output.slice(-2000),
    detail,
    output
  }
}
