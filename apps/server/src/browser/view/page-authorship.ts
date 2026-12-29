import { type Authorship, unknownAuthor } from "../../shared/untrusted.ts";

/**
 * Each answer comes from a request that started after the call, so it covers what the page said
 * just before it. Calls during a request share the next one, so that a page can't flood the server.
 */
export const createAuthorshipCheck = (ask: () => Promise<Authorship>) => {
  let last: Promise<unknown> = Promise.resolve();
  let waiting: Promise<Authorship> | undefined;
  return async () => {
    waiting ??= last.then(async () => {
      waiting = undefined;
      return ask().catch((error: unknown) => {
        console.error(error);
        return unknownAuthor;
      });
    });
    last = waiting;
    return waiting;
  };
};
