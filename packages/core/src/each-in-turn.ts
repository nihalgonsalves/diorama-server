import { setImmediate } from "node:timers/promises";

export const eachInTurn = async <Item>(
  items: readonly Item[],
  work: (item: Item) => Promise<unknown>,
): Promise<unknown[]> => {
  const errors: unknown[] = [];
  for (const item of items) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      await work(item);
    } catch (error) {
      errors.push(error);
    }
    // oxlint-disable-next-line no-await-in-loop -- SQLite blocks the event loop, so requests get a turn between items
    await setImmediate();
  }
  return errors;
};
