import { createConcurrencyLimiter, createConcurrencyQueue } from "@diorama-server/core/concurrency";

const limit = 4;
const queue = createConcurrencyQueue(limit);
const limiter = createConcurrencyLimiter(limit);

type Env = { SELF: { fetch: (url: string, init: { signal: AbortSignal }) => Promise<Response> } };

export default {
  fetch: async (request: Request, env: Env) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/cancel-holders") {
      const leaving = AbortSignal.timeout(200);
      await Promise.allSettled(
        Array.from({ length: limit }, async () =>
          env.SELF.fetch("http://queue/hold", { signal: leaving }),
        ),
      );
      return new Response();
    }
    if (pathname === "/slot") {
      await using slot = await limiter.acquire("all");
      return new Response(slot.outcome);
    }
    return queue.run(
      "all",
      async () => {
        await using holding = new AsyncDisposableStack();
        holding.use(await limiter.acquire("all"));
        await scheduler.wait(pathname === "/hold" ? 60_000 : 20);
        return new Response();
      },
      request.signal,
    );
  },
};
