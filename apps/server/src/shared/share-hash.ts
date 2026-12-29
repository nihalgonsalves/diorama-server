const reservedHashPrefix = "#_diorama/";

export const shareHash = `${reservedHashPrefix}share`;

export const linkableHash = (pageHash: string) =>
  pageHash.startsWith(reservedHashPrefix) ? "" : pageHash;
