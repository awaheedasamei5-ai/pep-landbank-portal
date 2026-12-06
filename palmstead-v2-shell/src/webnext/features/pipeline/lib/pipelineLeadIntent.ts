// A single, short-lived hand-off per client-side query cache. This is not
// a lead cache: a read starts only on an explicit client-open action. Only
// the matching route's normal verified query can consume that one read.
type Intent<T> = { viewer: object; scope: string; deadline: number; read: Promise<T> };
const HANDOFF_MS = 3_000;

export function createPipelineLeadIntent<T>() {
  const intents = new WeakMap<object, Intent<T>>();

  return {
    begin(cache: object, viewer: object, scope: string, read: () => Promise<T>, now = Date.now()) {
      const existing = intents.get(cache);
      if (existing?.viewer === viewer && existing.scope === scope && existing.deadline > now) return;
      const promise = read();
      // The destination may not consume it if navigation is superseded.
      // Keep the original rejection for React Query without an unhandled one.
      void promise.catch(() => {});
      const next = { viewer, scope, deadline: now + HANDOFF_MS, read: promise };
      intents.set(cache, next);
      setTimeout(() => {
        if (intents.get(cache) === next) intents.delete(cache);
      }, HANDOFF_MS);
    },
    take(cache: object, viewer: object, scope: string, now = Date.now()) {
      const intent = intents.get(cache);
      if (!intent) return;
      if (intent.deadline <= now) {
        intents.delete(cache);
        return;
      }
      if (intent.viewer !== viewer || intent.scope !== scope) return;
      intents.delete(cache);
      return intent.read;
    },
  };
}
