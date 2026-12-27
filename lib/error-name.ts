/**
 * lib/error-name.ts — recognise one of our own errors.
 *
 * The production build puts copies of a module into several bundles, each with
 * its own class. The queue and the engine client are shared between them, so an
 * error made by one copy arrives at a check in another, and `instanceof` says no.
 * It did for a dead engine, and the person read "Engine unreachable on /v1/init".
 * Each class sets `name` in its constructor, and that is the same in every copy.
 */
export function isErrorNamed<T extends Error = Error>(err: unknown, name: T["name"]): err is T {
  return err instanceof Error && err.name === name;
}
