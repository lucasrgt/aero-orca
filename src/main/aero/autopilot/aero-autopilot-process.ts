import type { ChildProcess } from 'node:child_process'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { runProcess, spawnProcess } from '@orca/process-host'
import type { ProcessSpec } from '@orca/process-host/process-spec'
import { forceTerminateProcessTree } from '@orca/process-host/process-tree-termination'
import { windowsSystem32Binary } from '@orca/process-host/windows-system-binary'
import { windowsJobObjectApi } from '../../windows/windows-job-object'
import { readWindowsProcessIdentityTableFresh } from '../../windows/windows-process-table'

const requireFromHere = createRequire(__filename)
const PROCESS_GATE = `
const { spawnProcess } = require(process.argv[1]);
let input = '';
let ending = false;
process.on('disconnect', () => {
  if (!ending && process.platform !== 'win32') {
    try { process.kill(-process.pid, 'SIGKILL'); } catch {}
    process.exit(1);
  }
});
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  const spec = JSON.parse(input);
  const child = spawnProcess({ ...spec, stdio: ['pipe', 'inherit', 'inherit'] });
  child.stdin.on('error', () => {});
  child.stdin.end(spec.input);
  child.once('error', error => { console.error(error.message); process.exitCode = 1; });
  child.once('close', code => {
    ending = true;
    if (process.connected) process.disconnect();
    process.exitCode = code === null ? 137 : code;
  });
});
`

/** The stdin gate prevents policy code from starting until its launcher belongs to the job. */
export async function runAeroAutopilotContainedProcess(spec: ProcessSpec) {
  const windows = process.platform === 'win32'
  const api = windows ? windowsJobObjectApi() : null
  const job = api?.createKillOnCloseJob() ?? null
  if (windows && (!api || job === null)) {
    throw new Error('Autopilot requires the native Windows kill-on-close job API')
  }
  let child: ChildProcess | undefined
  let termination: Promise<void> | undefined
  const terminate = (): Promise<void> => {
    termination ??= (async () => {
      if (api && job !== null) {
        const rows = await readWindowsProcessIdentityTableFresh().catch((error: unknown) => {
          api.terminateJob(job)
          throw error
        })
        const members = rows.filter((row) => api.isProcessInJob(job, row.pid) === true)
        if (!api.terminateJob(job)) {
          throw new Error('Autopilot could not terminate its policy job')
        }
        const deadline = performance.now() + 5_000
        for (;;) {
          const current = await readWindowsProcessIdentityTableFresh()
          if (
            !members.some((member) =>
              current.some(
                (row) => row.pid === member.pid && row.creationTimeMs === member.creationTimeMs
              )
            )
          ) {
            break
          }
          if (performance.now() >= deadline) {
            throw new Error('Autopilot policy processes did not exit after job termination')
          }
          await delay(25)
        }
      } else if (child && !(await forceTerminateProcessTree(child))) {
        throw new Error('Autopilot policy process group did not terminate')
      }
    })()
    return termination
  }
  const executionEnv = windows
    ? { ...spec.env, ComSpec: windowsSystem32Binary('cmd.exe') }
    : spec.env
  try {
    const result = await runProcess(
      {
        ...spec,
        program: process.execPath,
        args: ['-e', PROCESS_GATE, requireFromHere.resolve('@orca/process-host')],
        input: JSON.stringify({
          program: spec.program,
          args: spec.args,
          cwd: spec.cwd,
          input: spec.input,
          env: executionEnv
        }),
        env: {
          ...executionEnv,
          ELECTRON_RUN_AS_NODE: '1'
        },
        stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
        detached: !windows,
        launch: (launchSpec) => {
          child = spawnProcess(launchSpec)
          child.once('exit', () => {
            void terminate().catch(() => {})
          })
          if (
            api &&
            job !== null &&
            (child.pid === undefined ||
              !api.assignProcessToJob(job, child.pid) ||
              api.isProcessInJob(job, child.pid) !== true)
          ) {
            child.kill()
            throw new Error('Autopilot could not contain its policy process')
          }
          return { child, withdrawPendingLaunch: () => {} }
        }
      },
      'tail'
    )
    await terminate()
    return result
  } finally {
    await terminate()
  }
}
