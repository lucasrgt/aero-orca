import { app, ipcMain } from 'electron'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { AERO_CARD_EFFORTS } from '../../shared/aero/aero-autopilot-effort'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { setAeroKanbanCardEffort } from '../aero/aero-kanban-card-effort'
import {
  aeroCardIssueServices,
  createAeroCardIssue,
  readAeroIssueDraft
} from '../aero/intake/aero-card-issue'
import { assertAeroTrustedSender } from './aero-trusted-sender'

const CardInput = lazyZodSchema(() =>
  z.strictObject({
    path: z.string().max(4096).refine(isAbsolute),
    board: z.string().min(1).max(512),
    card: z.string().min(1).max(512)
  })
)
const EffortInput = lazyZodSchema(() => CardInput.extend({ effort: z.enum(AERO_CARD_EFFORTS) }))
const IssueInput = lazyZodSchema(() =>
  CardInput.extend({ digest: z.string().regex(/^[a-f0-9]{64}$/) })
)

/** What only the owner does to a card, from the main window: no agent tool or phone button does it. */
export function registerAeroCardActionHandlers(
  source: (requested: string) => Promise<string>
): void {
  const services = aeroCardIssueServices(app.getPath('userData'))
  ipcMain.handle('aeroKanban:setEffort', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    const { path, board, card, effort } = EffortInput.parse(given)
    await setAeroKanbanCardEffort(await source(path), board, card, effort)
  })
  ipcMain.handle('aeroKanban:issueDraft', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    const input = CardInput.parse(given)
    return readAeroIssueDraft(services, await source(input.path), input)
  })
  ipcMain.handle('aeroKanban:createIssue', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    const input = IssueInput.parse(given)
    return createAeroCardIssue(services, await source(input.path), input)
  })
}
