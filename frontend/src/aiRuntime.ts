// Pi uses these two APIs before they are available in the oldest supported WebKit.
// Load the fallbacks with the lazy chat module only.
function withResolvers<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept
    reject = fail
  })
  return {promise, resolve, reject}
}

if (!Promise.withResolvers)
  Object.defineProperty(Promise, 'withResolvers', {value: withResolvers, configurable: true, writable: true})

AbortSignal.any ??= (signals) => {
  const controller = new AbortController()
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort(signal.reason)
      break
    }
    signal.addEventListener('abort', () => controller.abort(signal.reason), {signal: controller.signal})
  }
  return controller.signal
}
