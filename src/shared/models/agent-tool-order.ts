/** Coordinates SDK tool execution with persistence of its preceding stream events. */
export function createAgentToolOrder(signal: AbortSignal) {
  const started = new Set<string>();
  const waiting = new Map<
    string,
    {
      promise: Promise<void>;
      resolve: () => void;
      reject: (reason: unknown) => void;
    }
  >();
  signal.addEventListener(
    'abort',
    () => {
      for (const call of waiting.values()) call.reject(signal.reason);
      waiting.clear();
      started.clear();
    },
    { once: true }
  );

  return {
    waitForStart: async (toolCallId: string): Promise<void> => {
      signal.throwIfAborted();
      if (started.has(toolCallId)) return;
      let call = waiting.get(toolCallId);
      if (!call) {
        let resolve!: () => void;
        let reject!: (reason: unknown) => void;
        const promise = new Promise<void>((done, fail) => {
          resolve = done;
          reject = fail;
        });
        call = { promise, resolve, reject };
        waiting.set(toolCallId, call);
      }
      await call.promise;
      signal.throwIfAborted();
    },
    didPersistStart: (toolCallId: string): void => {
      if (signal.aborted) return;
      started.add(toolCallId);
      waiting.get(toolCallId)?.resolve();
      waiting.delete(toolCallId);
    },
  };
}
