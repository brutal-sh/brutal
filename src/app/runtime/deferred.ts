export interface Deferred<T> {
  readonly promise: Promise<T>
  readonly resolve: (value: T | PromiseLike<T>) => void
  readonly reject: (reason?: unknown) => void
}

/**
 * A promise whose settlement is owned by the caller.
 *
 * Equivalent to `Promise.withResolvers()`, which is newer than the supported
 * browser baseline (`@/app/shell/support/baseline`) and therefore outside the
 * ES2023 lib; `es-toolkit` offers no counterpart.
 */
export function createDeferred<T>(): Deferred<T> {
  let resolve: Deferred<T>['resolve'] = () => undefined
  let reject: Deferred<T>['reject'] = () => undefined
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

export function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException('The operation was aborted', 'AbortError')
}

/** Detaches a caller from an in-flight operation and handles a late result or rejection. */
export function abortPending<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void promise.catch(() => undefined)
    return Promise.reject(abortReason(signal))
  }

  return new Promise<T>((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', onAbort)
    const onAbort = () => {
      cleanup()
      reject(abortReason(signal))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    void promise.then(
      (value) => {
        cleanup()
        resolve(value)
        return undefined
      },
      (error: unknown) => {
        cleanup()
        reject(
          error instanceof Error
            ? error
            : new Error(typeof error === 'string' ? error : 'Operation failed', { cause: error })
        )
        return undefined
      }
    )
  })
}
