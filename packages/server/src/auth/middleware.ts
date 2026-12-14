import type { MiddlewareHandler } from "hono";

/** Standalone single-user mode: injects the fixed local userId on every protected API request. */
export function createLocalUserMiddleware(localUserId: string): MiddlewareHandler {
  return async (c, next) => {
    c.set("userId", localUserId);
    await next();
  };
}
