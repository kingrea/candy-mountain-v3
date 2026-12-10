/**
 * Small readers for Jira's JSON, used by the read operations. Package-internal: not exported from the root entry.
 * Each one answers undefined (or null) for a value of the wrong kind rather than throwing.
 */

export function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

export function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** A string or a number as a string: Jira sends some ids as numbers (sprint ids, status category ids). */
export function idOf(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return stringOf(value)
}

export function numberOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** A Jira timestamp (`2026-01-17T12:34:00.000+0000`) as an ISO 8601 UTC string; null when absent or unreadable. */
export function isoOf(value: unknown): string | null {
  const text = stringOf(value)
  if (!text) return null
  const at = Date.parse(text.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'))
  return Number.isFinite(at) ? new Date(at).toISOString() : null
}

export function avatarOf(avatarUrls: unknown): string | null {
  const urls = objectOf(avatarUrls)
  return stringOf(urls?.['48x48']) ?? stringOf(urls?.['32x32']) ?? null
}

/** Rejects with the signal's reason once it aborts, without stopping the shared work behind `promise`. */
export function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise
  signal.throwIfAborted()
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}
