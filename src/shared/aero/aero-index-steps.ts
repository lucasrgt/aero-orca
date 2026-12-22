/** Work that yields wherever it may pause; the caller decides whether to. */
export type AeroIndexSteps<T> = Generator<undefined, T>

/** Runs the steps to the end without pausing. */
export function finishAeroIndexSteps<T>(steps: AeroIndexSteps<T>): T {
  for (;;) {
    const step = steps.next()
    if (step.done) {
      return step.value
    }
  }
}
