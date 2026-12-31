import { type TypeId, typeIdSchema } from "@diorama-server/core/type-ids";

const reservedHashPrefix = "#_diorama/";

export const shareHash = `${reservedHashPrefix}share`;
export const moveHash = `${reservedHashPrefix}move`;

const proposalPrefix = `${shareHash}/`;

export const proposalHash = (id: TypeId<"spr">) => `${proposalPrefix}${id}`;

export const proposalIdIn = (hash: string) =>
  hash.startsWith(proposalPrefix)
    ? typeIdSchema("spr").safeParse(hash.slice(proposalPrefix.length)).data
    : undefined;

export const linkableHash = (pageHash: string) =>
  pageHash.startsWith(reservedHashPrefix) ? "" : pageHash;
