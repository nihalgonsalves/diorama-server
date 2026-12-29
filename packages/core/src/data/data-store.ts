import type { Query, WriteBatch } from "@diorama-server/protocol/data";
import type { writeResultSchema } from "@diorama-server/protocol/data-api";
import type * as z from "zod/mini";

import type { DioramaAccess, NotFound, Refusal } from "../auth/authorization.ts";

import type { DataAccess } from "./data-rules.ts";
import type { ReadDocument } from "./data-writes.ts";
import type { PrivateArea } from "./private-areas.ts";

type Forbidden = { outcome: "forbidden" };

export type DocumentRead =
  | { outcome: "read"; seq: number; document: ReadDocument | null }
  | Forbidden;

export type QueryRead =
  | { outcome: "read"; seq: number; documents: ReadDocument[]; hasMore: boolean }
  | Forbidden;

export type QueryOptions = { maxBytes?: number; signal?: AbortSignal };

export type DataWriteResult = z.infer<typeof writeResultSchema>;

/** The store applies the diorama's rules to the reader in `access`. `write` reads the access and the rules again in its transaction. */
export type DataStore = {
  readerName: (access: DataAccess) => Promise<string | null>;
  get: (access: DataAccess, path: string) => Promise<DocumentRead>;
  query: (access: DataAccess, query: Query, options?: QueryOptions) => Promise<QueryRead>;
  write: (access: DataAccess, batch: WriteBatch) => Promise<DataWriteResult | NotFound>;
  listPrivateAreas: (access: DioramaAccess<"manage_page_data">) => Promise<PrivateArea[]>;
  clearPrivateArea: (
    access: DioramaAccess<"manage_page_data">,
    userId: string,
  ) => Promise<{ outcome: "cleared" } | Refusal>;
  erasePrivateAreaForAccountDeletion: (dioramaId: string, userId: string) => Promise<void>;
};
