import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { resolveAeroKanbanRoot } from '../../../cli/aero/aero-kanban-root'
import { checkAeroNya } from '../../../cli/aero/aero-nya-operations'
import { resolveAeroNyaJudge, type AeroJudgeSpend } from '../../../cli/aero/aero-nya-judge-process'
import { userConfigPath } from '../../../cli/aero/aero-nya-judge-config'
import { parseAeroAutopilotPolicy } from '../../../shared/aero/aero-autopilot-policy'
import {
  aeroAutopilotProofGaps,
  proveAeroAutopilotCriteria,
  type AeroAutopilotBinding,
  type AeroAutopilotProofFacts
} from '../../../shared/aero/aero-autopilot-proof'
import { compileAeroNyaGlob, matchesAeroNyaScope } from '../../../shared/aero/aero-nya-glob'
import { readString, readTables } from '../../../shared/aero/aero-kanban-tables'
import { aeroKanbanCardTextHash } from '../../../shared/aero/aero-kanban-text-hash'
import { isAeroTomlTable } from '../../../shared/aero/aero-toml-document-writer'
import { readAeroAutopilotPolicyFile } from '../data-store/aero-data-location'
import { AeroAutonomyPause } from '../autonomy/aero-autonomy-pause'
import { aeroCredentialFreeEnv } from './aero-autopilot-agent-env'
import { runAeroAutopilotCheck, type AeroAutopilotCheck } from './aero-autopilot-check'
import {
  readAeroAutopilotGitFacts,
  readAeroAutopilotTestFile,
  resolveAeroAutopilotCommit,
  runAeroAutopilotGit
} from './aero-autopilot-git'
import { assertAeroAutopilotSnapshot, takeAeroAutopilotSnapshot } from './aero-autopilot-snapshot'
import { isAeroAutopilotBug } from '../../../shared/aero/aero-autopilot-regression'
import { proveAeroAutopilotRed } from './aero-autopilot-red-proof'

export async function verifyAeroAutopilotCandidate(input: {
  path: string
  sourcePath?: string
  controlPaths?: string[]
  board: string
  card: string
  branch: string
  base?: string
  bindings: AeroAutopilotBinding[]
  signal?: AbortSignal
  judgeEnv?: NodeJS.ProcessEnv
  judgeSpend?: AeroJudgeSpend
}) {
  const root = await realpath(input.path)
  const source = await realpath(input.sourcePath ?? input.path)
  if (
    (await realpath((await runAeroAutopilotGit(root, ['rev-parse', '--show-toplevel'])).trim())) !==
    root
  ) {
    throw new Error('Autopilot verification requires the repository top level')
  }
  const boardRoot = await resolveAeroKanbanRoot(source)
  const store = createAeroKanbanStore(boardRoot)
  const snapshot = await takeAeroAutopilotSnapshot(source, [
    await store.boardPath(input.board),
    userConfigPath(),
    join(homedir(), '.gitconfig'),
    ...(input.controlPaths ?? [])
  ])
  const candidateSnapshot = root === source ? snapshot : await takeAeroAutopilotSnapshot(root)
  const document = await store.read(input.board)
  const card =
    document &&
    readTables(document.tree, 'card').find((entry) => readString(entry, 'id') === input.card)
  if (!card || !isAeroTomlTable(card.readiness) || !isAeroTomlTable(card.spec)) {
    throw new Error(
      'Autopilot verification requires a card with readiness and an acceptance specification'
    )
  }
  const policyFile = await readAeroAutopilotPolicyFile(source)
  if (policyFile.status !== 'read') {
    throw new Error('Autopilot verification requires an explicit readable policy')
  }
  const reading = parseAeroAutopilotPolicy(policyFile.text)
  if (!reading.valid) {
    throw new Error(reading.errors.join('; '))
  }
  const policy = reading.policy
  if (policy.merge.protected_paths.some((pattern) => compileAeroNyaGlob(pattern) === undefined)) {
    throw new Error('Autopilot policy contains an invalid protected-path pattern')
  }
  const base = await resolveAeroAutopilotCommit(
    root,
    input.base ?? `refs/remotes/origin/${policy.base_branch}`
  )
  const head = await resolveAeroAutopilotCommit(root, input.branch)
  const facts = await readAeroAutopilotGitFacts(root, base, head)
  const protectedPaths = facts.changed.filter((path) =>
    matchesAeroNyaScope(
      [
        '.nya',
        '.nya/**',
        '.aerofortress',
        '.aerofortress/**',
        '.github',
        '.github/**',
        'orca.yaml',
        ...policy.merge.protected_paths
      ],
      [path]
    )
  )
  const acceptance = readTables(card.spec, 'acceptance')
  const stale = readString(card.readiness, 'text_hash') !== aeroKanbanCardTextHash(card)
  const specStale =
    card.spec.edited !== true && readString(card.spec, 'text_hash') !== aeroKanbanCardTextHash(card)
  const verdict = stale || specStale ? 'stale' : readString(card.readiness, 'verdict')
  const bug = isAeroAutopilotBug({
    title: readString(card, 'title'),
    category: readString(card, 'category'),
    pipeline: readString(card, 'pipeline'),
    desc: readString(card, 'desc')
  })
  const scratch = await mkdtemp(join(tmpdir(), 'aero-autopilot-verify-'))
  const fresh = join(scratch, 'checkout')
  const checks: AeroAutopilotCheck[] = []
  let nya: 'pass' | 'not-applicable' | 'fail' | 'error' = 'error'
  let nyaError = ''
  let regressionProof: AeroAutopilotProofFacts['regressionProof'] = bug
    ? 'unproven'
    : 'not-applicable'
  let regressionDetail = ''
  try {
    if (!facts.clean || protectedPaths.length > 0) {
      throw new Error(
        !facts.clean
          ? 'the source worktree is dirty'
          : `protected paths changed: ${protectedPaths.join(', ')}`
      )
    }
    await runAeroAutopilotGit(root, [
      'clone',
      '--no-local',
      '--no-hardlinks',
      '--no-checkout',
      '--',
      root,
      fresh
    ])
    await assertAeroAutopilotSnapshot(snapshot)
    await runAeroAutopilotGit(fresh, ['checkout', '--detach', head])
    const freshSnapshot = await takeAeroAutopilotSnapshot(fresh)
    const intact = async () => {
      input.signal?.throwIfAborted()
      await assertAeroAutopilotSnapshot(snapshot)
      await assertAeroAutopilotSnapshot(candidateSnapshot)
      await assertAeroAutopilotSnapshot(freshSnapshot)
      if (
        (await resolveAeroAutopilotCommit(fresh, 'HEAD')) !== head ||
        (await resolveAeroAutopilotCommit(root, input.branch)) !== head ||
        (await resolveAeroAutopilotCommit(
          root,
          input.base ?? `refs/remotes/origin/${policy.base_branch}`
        )) !== base
      ) {
        throw new Error('a pinned verification commit moved')
      }
    }
    await intact()
    const baseNya = await runAeroAutopilotGit(fresh, ['ls-tree', base, '--', '.nya'])
    if (baseNya === '') {
      nya = 'not-applicable'
    } else {
      try {
        const result = await checkAeroNya(
          fresh,
          { base },
          {
            resolveJudge: async () =>
              resolveAeroNyaJudge(source, {
                signal: input.signal,
                env: input.judgeEnv && (await aeroCredentialFreeEnv(input.judgeEnv, scratch)),
                quotaBound: Boolean(input.judgeEnv),
                spend: input.judgeSpend
              })
          }
        )
        nya = result.passed ? 'pass' : 'fail'
        nyaError = JSON.stringify(result)
      } catch (error) {
        if (error instanceof AeroAutonomyPause) {
          throw error
        }
        nyaError = error instanceof Error ? error.message : String(error)
      }
    }
    await intact()
    if (nya === 'pass' || nya === 'not-applicable') {
      for (const [name, command] of Object.entries(policy.checks)) {
        if (!command.trim()) {
          continue
        }
        const { output: _output, ...check } = await runAeroAutopilotCheck(
          fresh,
          scratch,
          name,
          command,
          input.signal
        )
        checks.push(check)
        await intact()
        if (checks.at(-1)?.status !== 'pass') {
          break
        }
      }
    }
    if (bug && checks.some((check) => check.name === 'test' && check.status === 'pass')) {
      const red = await proveAeroAutopilotRed({
        root,
        candidate: fresh,
        scratch,
        base,
        head,
        bindings: input.bindings,
        build: policy.checks.build,
        test: policy.checks.test,
        intact,
        signal: input.signal
      })
      regressionProof = red.proof
      regressionDetail = red.detail
    }
    const criteria = await proveAeroAutopilotCriteria(
      acceptance.length,
      input.bindings,
      checks.find((check) => check.name === 'test')?.status ?? 'none',
      (path) => readAeroAutopilotTestFile(fresh, head, path)
    )
    const requiredChecks = Object.entries(policy.checks).filter(([, command]) => command.trim())
    const dirtyAfter = await runAeroAutopilotGit(fresh, [
      'diff',
      '--no-ext-diff',
      '--no-textconv',
      '--name-only',
      head
    ])
    const verificationPassed =
      facts.clean &&
      dirtyAfter === '' &&
      checks.length > 0 &&
      checks.length === requiredChecks.length &&
      checks.every((check) => check.status === 'pass')
    const gaps = aeroAutopilotProofGaps({
      verificationPassed,
      integrityClean: true,
      protectedPaths,
      checks,
      nya,
      criteria,
      expectedCriteria: acceptance.length,
      bug,
      regressionProof,
      regressionDetail,
      verdict
    })
    await intact()
    return {
      base_sha: base,
      verified_sha: head,
      commits: facts.commits,
      changed: facts.changed,
      checks,
      nya,
      nya_detail: nyaError,
      criteria_proof: criteria,
      regression_proof: regressionProof,
      regression_detail: regressionDetail,
      fully_proven: gaps.length === 0,
      verification_passed: verificationPassed,
      gaps
    }
  } finally {
    // Only this freshly allocated temporary directory is removed; no repository worktree is deleted.
    if (
      resolve(scratch).startsWith(resolve(tmpdir()) + (process.platform === 'win32' ? '\\' : '/'))
    ) {
      await rm(scratch, { recursive: true, force: true })
    }
  }
}
