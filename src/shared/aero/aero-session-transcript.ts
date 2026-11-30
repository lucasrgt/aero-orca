type Event = Record<string, unknown>

function record(value: unknown): value is Event {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function reconstructAeroTranscript(legacy: unknown[], sidecar: string) {
  const events = legacy.filter(record).map((event) => ({ ...event }))
  let invalidRecords = legacy.length - events.length
  let orphanedPatches = 0
  let sidecarRecords = 0
  for (const line of sidecar.split('\n').filter((value) => value.trim())) {
    let event: unknown
    try {
      event = JSON.parse(line)
    } catch {
      invalidRecords += 1
      continue
    }
    sidecarRecords += 1
    if (!record(event)) {
      invalidRecords += 1
      continue
    }
    if (typeof event.__patch !== 'string') {
      events.push(event)
      continue
    }
    const target = events.findLastIndex((candidate) => candidate.id === event.__patch)
    if (target === -1) {
      orphanedPatches += 1
    } else if (record(event.fields)) {
      events[target] = { ...events[target], ...event.fields }
    } else {
      invalidRecords += 1
    }
  }
  return { events, invalidRecords, orphanedPatches, sidecarRecords }
}
