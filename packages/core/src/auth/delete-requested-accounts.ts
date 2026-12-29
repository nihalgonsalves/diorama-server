import { eachInTurn } from "../each-in-turn.ts";
import type { Stores } from "../stores.ts";

const maxAccountsPerRun = 5;
const maxItemsPerRun = 300;
const longestRequestInProgress = Temporal.Duration.from({ minutes: 3 });

type Step = (
  maxItems: number,
) => Promise<{ type: "erased"; items: number } | { type: "failed"; errors: unknown[] }>;

type DeletionStores = Pick<Stores, "accountDeletions" | "comments" | "data">;

const eraseAll =
  <Item>(list: (limit: number) => Promise<Item[]>, erase: (item: Item) => Promise<void>): Step =>
  async (maxItems) => {
    const items = await list(maxItems);
    const errors = await eachInTurn(items, erase);
    if (errors.length > 0) return { type: "failed", errors };
    return { type: "erased", items: items.length };
  };

const continueDeletion = async (
  { accountDeletions, comments, data }: DeletionStores,
  userId: string,
  maxItems: number,
): Promise<unknown[]> => {
  const steps = [
    eraseAll(
      async (limit) => accountDeletions.listOwnDioramas(userId, limit),
      async (location) => accountDeletions.purgeOwnDiorama(userId, location),
    ),
    eraseAll(
      async (limit) => accountDeletions.listDioramasWithDataBy(userId, limit),
      async (dioramaId) => {
        await data.erasePrivateAreaForAccountDeletion(dioramaId, userId);
        await accountDeletions.forgetDataContributor(userId, dioramaId);
      },
    ),
    eraseAll(
      async (limit) => comments.listIdsBy(userId, limit),
      async (id) => comments.eraseForAccountDeletion(userId, id),
    ),
  ];
  let itemsLeft = maxItems;
  for (const step of steps) {
    // oxlint-disable-next-line no-await-in-loop -- each step follows the last
    const result = await step(itemsLeft);
    if (result.type === "failed") return result.errors;
    itemsLeft -= result.items;
    if (itemsLeft === 0) return [];
  }
  await accountDeletions.deleteUser(userId);
  return [];
};

/** Can stop anywhere: the next run lists what is left. */
export const deleteRequestedAccounts = async (
  stores: DeletionStores,
  maxItems = maxItemsPerRun,
): Promise<unknown[]> => {
  const { accountDeletions } = stores;
  const errors: unknown[] = [];
  const userIds = await accountDeletions.takeRequested(longestRequestInProgress, maxAccountsPerRun);
  const maxItemsPerAccount = Math.ceil(maxItems / userIds.length);
  for (const userId of userIds) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- one account at a time
      errors.push(...(await continueDeletion(stores, userId, maxItemsPerAccount)));
    } catch (error) {
      errors.push(error);
    }
  }
  try {
    await accountDeletions.deleteEmptiedOrgs();
  } catch (error) {
    errors.push(error);
  }
  return errors;
};
