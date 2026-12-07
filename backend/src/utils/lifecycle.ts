/**
 * Shutdown hooks run after the HTTP server stops accepting connections and
 * in-flight requests finish (e.g. disconnecting Prisma, flushing queues).
 */
type ShutdownHook = () => Promise<void>;

const hooks: ShutdownHook[] = [];

export function onShutdown(hook: ShutdownHook): void {
  hooks.push(hook);
}

export function getShutdownHooks(): readonly ShutdownHook[] {
  return hooks;
}
