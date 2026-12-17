/** Cancellation helpers also bound dependencies which do not cooperate with signals. */
export interface Deadline { signal: AbortSignal; readonly expiresAt: number; readonly timedOut: boolean; dispose(): void; }

export class RunTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Timed out after ${timeoutMs}ms`);
    this.name = "TimeoutError";
  }
}

export function isTimeoutReason(reason: unknown): boolean {
  return reason instanceof Error && reason.name === "TimeoutError";
}

export function createDeadline(timeoutMs: number, parent?: AbortSignal): Deadline {
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => {
    timedOut = isTimeoutReason(parent?.reason);
    controller.abort(parent?.reason ?? new Error("Cancelled"));
  };
  if (parent?.aborted) onAbort();
  else parent?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new RunTimeoutError(timeoutMs));
  }, timeoutMs);
  return {
    signal: controller.signal, expiresAt: Date.now() + timeoutMs,
    get timedOut() { return timedOut; },
    dispose() {
      clearTimeout(timer);
      parent?.removeEventListener("abort", onAbort);
      if (!controller.signal.aborted) controller.abort(new Error("Execution closed"));
    },
  };
}

export function withAbort<T>(work: PromiseLike<T>, signal?: AbortSignal): Promise<T> {
  const promise = Promise.resolve(work);
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(signal.reason ?? new Error("Cancelled"));
    };
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    promise.then(
      value => { signal.removeEventListener("abort", abort); resolve(value); },
      error => { signal.removeEventListener("abort", abort); reject(error); },
    );
  });
}

/** Allow a transport to report its final known usage on cancellation, without waiting for a stuck iterator. */
export async function drainOnAbort(pending: PromiseLike<unknown>): Promise<void> {
  const grace = createDeadline(80);
  try { await withAbort(pending, grace.signal); }
  catch { /* The original cancellation remains authoritative. */ }
  finally { grace.dispose(); }
}

export async function* abortableStream<T>(stream: AsyncIterable<T>, signal: AbortSignal): AsyncGenerator<T> {
  const iterator = stream[Symbol.asyncIterator]();
  let ended = false;
  try {
    for (;;) {
      signal.throwIfAborted();
      const step = await withAbort(iterator.next(), signal);
      if (step.done) { ended = true; return; }
      yield step.value;
    }
  } finally {
    if (!ended && iterator.return) {
      const closing = Promise.resolve(iterator.return()).catch(() => undefined);
      if (signal.aborted) await drainOnAbort(closing);
      else await withAbort(closing, signal);
    }
  }
}

export async function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await withAbort(new Promise<void>(resolve => { timer = setTimeout(resolve, ms); }), signal);
  } finally {
    clearTimeout(timer);
  }
}
