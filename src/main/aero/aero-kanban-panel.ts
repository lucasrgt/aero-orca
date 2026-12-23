import { isAbsolute } from 'node:path'
import { resolveAeroKanbanRoot } from '../../cli/aero/aero-kanban-root'
import { ensureAeroStoreWatch } from './data-store/aero-data-store-watch'
import { createAeroKanbanStore } from '../../cli/aero/aero-kanban-store'
import { readString, readStrings, readTables } from '../../shared/aero/aero-kanban-tables'
import { isAeroTomlTable } from '../../shared/aero/aero-toml-document-writer'
import { aeroCardEffortChoice } from '../../shared/aero/aero-autopilot-effort'
import { isAeroDismissedSuggestion } from '../../shared/aero/aero-kanban-suggestion'
import { suggestsAeroKanbanSplit } from '../../shared/aero/aero-kanban-refinement'
import { aeroKanbanCardTextHash } from '../../shared/aero/aero-kanban-text-hash'
import type { AeroKanbanPanelSnapshot } from '../../shared/aero/aero-kanban-panel'
import {
  aeroAutopilotCardFacts,
  aeroAutopilotPanelFields
} from './autopilot/aero-autopilot-approval'
import { isAeroAutopilotRunActive } from './autopilot/aero-autopilot-run-control'

export async function readAeroKanbanPanel(
  given: unknown,
  authorize: (path: string) => Promise<string>
): Promise<AeroKanbanPanelSnapshot> {
  if (typeof given !== 'string' || !isAbsolute(given)) {
    throw new Error('Kanban requires an absolute project path.')
  }
  const requested = await authorize(given)
  const root = await authorize(await resolveAeroKanbanRoot(requested))
  await ensureAeroStoreWatch(root)
  const { boards, skipped } = await createAeroKanbanStore(root).readAll()
  return {
    root,
    skipped,
    boards: [...boards.values()].map(({ stem, tree }) => ({
      stem,
      name: readString(tree, 'name') || stem,
      columns: readTables(tree, 'column').map((column) => ({
        id: readString(column, 'id'),
        title: readString(column, 'title')
      })),
      cards: readTables(tree, 'card').map((card) => ({
        id: readString(card, 'id'),
        title: readString(card, 'title'),
        desc: readString(card, 'desc'),
        column: readString(card, 'column'),
        priority: readString(card, 'priority'),
        ...aeroAutopilotPanelFields(
          card,
          isAeroAutopilotRunActive(root, stem, readString(card, 'id'))
        ),
        ...(card.suggested === true
          ? {
              suggested: true,
              suggestion: {
                reason: readString(card, 'suggestion_reason'),
                source: readString(card, 'suggestion_source'),
                facts: aeroAutopilotCardFacts(card)
              }
            }
          : {}),
        ...(isAeroDismissedSuggestion(card) && isAeroTomlTable(card.outcome)
          ? {
              dismissed: {
                reason: readString(card, 'suggestion_reason'),
                source: readString(card, 'suggestion_source'),
                at: readString(card.outcome, 'at')
              }
            }
          : {}),
        effort: aeroCardEffortChoice(readString(card, 'effort')),
        ...(isAeroTomlTable(card.readiness)
          ? {
              readiness: {
                verdict: readString(card.readiness, 'verdict'),
                score:
                  typeof card.readiness.score === 'bigint'
                    ? Number(card.readiness.score)
                    : typeof card.readiness.score === 'number'
                      ? card.readiness.score
                      : 0,
                checks: Array.isArray(card.readiness.checks)
                  ? card.readiness.checks.filter(
                      (value): value is boolean => typeof value === 'boolean'
                    )
                  : [],
                missingQuestions: readStrings(card.readiness, 'missing_questions'),
                risk: readString(card.readiness, 'risk'),
                estimateMin:
                  typeof card.readiness.estimate_min === 'bigint'
                    ? Number(card.readiness.estimate_min)
                    : typeof card.readiness.estimate_min === 'number'
                      ? card.readiness.estimate_min
                      : 0,
                splitInto: readStrings(card.readiness, 'split_into'),
                splitSuggested:
                  readString(card, 'split_from') === '' &&
                  readStrings(card.readiness, 'split_into').length === 0 &&
                  isAeroTomlTable(card.spec) &&
                  suggestsAeroKanbanSplit(readStrings(card.spec, 'assumptions')),
                stale:
                  readString(card.readiness, 'text_hash') === '' ||
                  readString(card.readiness, 'text_hash') !== aeroKanbanCardTextHash(card)
              }
            }
          : {}),
        ...(isAeroTomlTable(card.spec)
          ? {
              spec: {
                story: readString(card.spec, 'story'),
                refinedAt: readString(card.spec, 'refined_at'),
                edited: card.spec.edited === true,
                assumptions: readStrings(card.spec, 'assumptions'),
                ...(isAeroTomlTable(card.spec.assumptions_tr)
                  ? {
                      assumptionsTr: {
                        lang: readString(card.spec.assumptions_tr, 'lang'),
                        items: readStrings(card.spec.assumptions_tr, 'items')
                      }
                    }
                  : {}),
                acceptance: readTables(card.spec, 'acceptance').map((criterion) => ({
                  given: readString(criterion, 'given'),
                  when: readString(criterion, 'when'),
                  // oxlint-disable-next-line unicorn/no-thenable -- SAFETY: Given/When/Then is the card specification schema.
                  then: readString(criterion, 'then')
                }))
              }
            }
          : {}),
        attachments: readTables(card, 'attachments').map((item) => ({
          name: readString(item, 'name'),
          path: readString(item, 'path'),
          kind: readString(item, 'kind'),
          note: readString(item, 'note')
        })),
        ...(readString(card, 'split_from') === ''
          ? {}
          : { splitFrom: readString(card, 'split_from') }),
        blockedBy: readStrings(card, 'blocked_by'),
        blocks: readStrings(card, 'blocks'),
        clarifications: readTables(card, 'clarifications').map((question) => ({
          id: readString(question, 'id'),
          question: readString(question, 'question'),
          answer: readString(question, 'answer'),
          options: readStrings(question, 'options'),
          ...(isAeroTomlTable(question.tr)
            ? {
                tr: {
                  lang: readString(question.tr, 'lang'),
                  question: readString(question.tr, 'question'),
                  options: readStrings(question.tr, 'options')
                }
              }
            : {})
        })),
        subtasks: readTables(card, 'subtasks').map((subtask) => ({
          title: readString(subtask, 'title'),
          done: subtask.done === true
        }))
      }))
    }))
  }
}
