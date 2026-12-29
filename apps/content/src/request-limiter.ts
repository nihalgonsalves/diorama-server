import { contentRequestLimit } from "@diorama-server/core/content/request-limit";

/** The shape of Cloudflare's rate limit binding. */
export type RequestLimiter = {
  limit: (options: { key: string }) => Promise<{ success: boolean }>;
};

export const createMemoryRequestLimiter = (): RequestLimiter => {
  const { requests, periodSeconds } = contentRequestLimit;
  const counts = new Map<string, number>();
  let periodStartedAt = performance.now();
  return {
    limit: async ({ key }) => {
      const now = performance.now();
      if (now - periodStartedAt >= periodSeconds * 1000) {
        counts.clear();
        periodStartedAt = now;
      }
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { success: count <= requests };
    },
  };
};
