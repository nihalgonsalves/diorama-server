import { createConcurrencyLimiter, type Slot } from "@diorama-server/core/concurrency";

import type { IssuedGrant } from "./grant-cookie.ts";

/** A diorama's page runs as its viewer, so it gets only a share of what the viewer may have open. */
export const createGrantLimiter = ({
  perPerson,
  perDiorama,
}: {
  perPerson: number;
  perDiorama: number;
}) => {
  const openByPerson = createConcurrencyLimiter(perPerson);
  const openByDiorama = createConcurrencyLimiter(perDiorama);
  return {
    acquire: async ({ userId, dioramaId }: IssuedGrant): Promise<Slot> => {
      const dioramaSlot = await openByDiorama.acquire(`${userId}:${dioramaId}`);
      if (dioramaSlot.outcome === "at-capacity") return dioramaSlot;
      const personSlot = await openByPerson.acquire(userId);
      if (personSlot.outcome === "at-capacity") {
        await dioramaSlot[Symbol.asyncDispose]();
        return personSlot;
      }
      return {
        outcome: "acquired",
        [Symbol.asyncDispose]: async () => {
          await dioramaSlot[Symbol.asyncDispose]();
          await personSlot[Symbol.asyncDispose]();
        },
      };
    },
  };
};

export type GrantLimiter = ReturnType<typeof createGrantLimiter>;
