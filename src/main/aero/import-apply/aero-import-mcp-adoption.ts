import { randomUUID } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { changeHostEntries } from '../../mcp-servers/mcp-host-list'
import { MCP_PLAN_FILE, MCP_RECEIPT_FILE, McpPlanFileSchema } from './aero-import-mcp-plan-file'

/** A deterministic failure must not retry on every launch forever. */
const MAX_ATTEMPTS = 3

const ReceiptSchema = z.object({
  status: z.enum(['complete', 'incomplete']),
  attempts: z.number(),
  results: z
    .array(
      z.object({
        name: z.string(),
        status: z.enum(['added', 'already-there', 'failed']),
        reason: z.string().optional()
      })
    )
    .optional()
})
type Receipt = z.infer<typeof ReceiptSchema>

const readJson = async (path: string): Promise<unknown> => {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}
const writeReceipt = (userData: string, receipt: Receipt) =>
  writeFile(
    join(userData, MCP_RECEIPT_FILE),
    JSON.stringify({ ...receipt, at: new Date().toISOString() }, null, 2),
    { mode: 0o600 }
  )

/**
 * On the first open of a profile built by `import apply`: puts the planned servers into the host's MCP
 * list through Orca's own list writer (the command line cannot load it). A server whose name the list
 * already has is left as it is. The plan holds environment values, so it is removed once adopted, and
 * the receipt carries names only. `onChanged` runs after a write, so an open Settings page refreshes. A failure is retried on the next open, three attempts in all.
 */
export async function adoptAeroMcpServers(
  userData: string,
  folder: string,
  onChanged: () => void = () => undefined
): Promise<void> {
  const planPath = join(userData, MCP_PLAN_FILE)
  const plan = McpPlanFileSchema.safeParse(await readJson(planPath))
  const previous = ReceiptSchema.safeParse(await readJson(join(userData, MCP_RECEIPT_FILE)))
  const attempts = previous.success ? previous.data.attempts : 0
  if (previous.success && previous.data.status === 'complete') {
    // Adopted already; a plan left behind (it holds environment values) is not adopted again.
    await rm(planPath, { force: true })
    return
  }
  if (attempts >= MAX_ATTEMPTS) {
    return
  }
  if (!plan.success) {
    // No plan is the normal case; a plan that does not parse is reported once and never retried.
    if ((await readJson(planPath)) !== null) {
      await writeReceipt(userData, { status: 'incomplete', attempts: MAX_ATTEMPTS })
    }
    return
  }
  const results: NonNullable<Receipt['results']> = []
  try {
    await changeHostEntries(folder, (entries) => {
      results.length = 0
      const taken = new Set(entries.map((entry) => entry.server.name))
      const added = plan.data.servers.flatMap(({ server, workspaces }) => {
        if (taken.has(server.name)) {
          results.push({ name: server.name, status: 'already-there' })
          return []
        }
        taken.add(server.name)
        results.push({ name: server.name, status: 'added' })
        const id = randomUUID()
        return [{ server, extras: { id, workspaces }, id }]
      })
      return [...entries, ...added]
    })
  } catch (error) {
    await writeReceipt(userData, {
      status: 'incomplete',
      attempts: attempts + 1,
      results: [
        {
          name: '(all)',
          status: 'failed',
          reason: error instanceof Error ? error.message.slice(0, 200) : 'The list was not written'
        }
      ]
    })
    return
  }
  await writeReceipt(userData, { status: 'complete', attempts: attempts + 1, results })
  await rm(planPath, { force: true })
  if (results.some((result) => result.status === 'added')) {
    onChanged()
  }
}
