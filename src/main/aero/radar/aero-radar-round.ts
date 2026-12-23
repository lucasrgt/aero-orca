import { randomUUID } from 'node:crypto'
import {
  parseAeroRadarBoard,
  parseAeroRadarFindings
} from '../../../shared/aero/radar/aero-radar-answer'
import { aeroRadarBoardPrompt } from '../../../shared/aero/radar/aero-radar-board-prompt'
import type { AeroRadarWork } from '../../../shared/aero/radar/aero-radar-next-work'
import {
  aeroRadarDigPrompt,
  aeroRadarScanPrompt
} from '../../../shared/aero/radar/aero-radar-prompt'
import type { AeroRadarSettings } from '../../../shared/aero/radar/aero-radar-settings'
import {
  aeroRadarChain,
  aeroRadarChildren,
  applyAeroRadarDig,
  type AeroRadarBoard,
  type AeroRadarFinding,
  type AeroRadarPilot,
  type AeroRadarTree
} from '../../../shared/aero/radar/aero-radar-tree'
import type { AeroRadarModelInput } from './aero-radar-model'
import { aeroRadarPilotTask } from './aero-radar-pilot'

export type AeroRadarRunnable = Exclude<AeroRadarWork, { origin: 'wait' }>

function findingsIn(answer: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(answer.findings)) {
    throw new Error('no-answer')
  }
  return answer
}

/** What one round asks, and how its answer changes the tree as it is when the answer arrives. */
export type AeroRadarTask = {
  prompt: string
  task: AeroRadarModelInput['task']
  /** Makes the folder the model works in and notes it in the tree. */
  open?: (change: AeroRadarChange) => Promise<string>
  /** Throws `no-answer` when the answer is not what was asked for. */
  read: (answer: Record<string, unknown>, now: Date) => AeroRadarResult | Promise<AeroRadarResult>
  /** What a failure leaves in the tree, besides the round. */
  fail?: (tree: AeroRadarTree, error: string, now: Date) => AeroRadarTree
}
export type AeroRadarChange = (apply: (tree: AeroRadarTree) => AeroRadarTree) => Promise<void>
export type AeroRadarResult = {
  found: readonly AeroRadarFinding[]
  board: AeroRadarBoard | null
  pilot?: AeroRadarPilot
  apply: (tree: AeroRadarTree) => { tree: AeroRadarTree; kept: readonly AeroRadarFinding[] }
}

function reviewTask(
  settings: AeroRadarSettings,
  tree: AeroRadarTree,
  target: AeroRadarFinding
): AeroRadarTask {
  const children = aeroRadarChildren(tree, target.id)
  return {
    prompt: aeroRadarBoardPrompt(settings, aeroRadarChain(tree, target.id), target, children),
    task: 'board',
    read: (answer, now) => {
      const board = parseAeroRadarBoard(answer, now.toISOString(), children.length)
      if (!board) {
        throw new Error('no-answer')
      }
      return {
        found: [],
        board,
        apply: (current) => ({
          tree: {
            ...current,
            findings: current.findings.map((finding) =>
              finding.id === target.id ? { ...finding, board } : finding
            )
          },
          kept: []
        })
      }
    }
  }
}

export function aeroRadarTask(
  settings: AeroRadarSettings,
  tree: AeroRadarTree,
  work: AeroRadarRunnable,
  now: Date,
  pilots: string
): AeroRadarTask {
  const titles = tree.findings.map((finding) => finding.title)
  if (!('target' in work)) {
    return {
      prompt: aeroRadarScanPrompt(settings, tree, work.origin, now),
      task: 'research',
      read: (answer, at) => {
        const found = parseAeroRadarFindings(
          findingsIn(answer),
          { oneOf: settings.lenses },
          titles,
          {
            parent: '',
            depth: 0,
            origin: work.origin,
            now: at.toISOString(),
            id: randomUUID
          }
        )
        return {
          found,
          board: null,
          apply: (current) => ({
            tree: { ...current, findings: [...current.findings, ...found] },
            kept: found
          })
        }
      }
    }
  }
  const target = tree.findings.find((finding) => finding.id === work.target)
  if (!target) {
    throw new Error('This finding no longer exists')
  }
  if (work.origin === 'board') {
    return reviewTask(settings, tree, target)
  }
  if (work.origin === 'pilot') {
    return aeroRadarPilotTask(settings, aeroRadarChain(tree, target.id), target, pilots, now)
  }
  return {
    prompt: aeroRadarDigPrompt(
      settings,
      aeroRadarChain(tree, target.id),
      target,
      aeroRadarChildren(tree, target.id)
    ),
    task: 'research',
    read: (answer, at) => {
      const found = parseAeroRadarFindings(findingsIn(answer), { always: target.lens }, titles, {
        parent: target.id,
        depth: target.depth + 1,
        origin: work.origin,
        now: at.toISOString(),
        id: randomUUID
      })
      return {
        found,
        board: null,
        apply: (current) =>
          applyAeroRadarDig(
            current,
            target.id,
            target.decided_at,
            found,
            work.origin === 'auto-dig'
          )
      }
    }
  }
}
