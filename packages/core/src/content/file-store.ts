export type StreamedPut = { outcome: "stored" } | { outcome: "mismatch" };

export type ByteRange = { firstByte: number; lastByte: number };

export const fileDeletionTimeout = Temporal.Duration.from({ seconds: 30 });

/** Each object belongs to one diorama. Its key is the SHA-256 of its content, so writes are idempotent. */
export type OrgFileStore = {
  put: (dioramaId: string, sha256: string, content: Uint8Array) => Promise<void>;
  /** Storage refuses the object unless the body has the `sha256` digest. */
  putStream: (
    dioramaId: string,
    sha256: string,
    body: ReadableStream<Uint8Array>,
    size: number,
  ) => Promise<StreamedPut>;
  stream: (
    dioramaId: string,
    sha256: string,
    range?: ByteRange,
  ) => Promise<ReadableStream<Uint8Array> | undefined>;
  copy: (fromDioramaId: string, toDioramaId: string, sha256: string) => Promise<void>;
  /** Gives up after `fileDeletionTimeout`, before its deletion lease ends. */
  delete: (dioramaId: string, sha256: string) => Promise<void>;
  deleteDiorama: (dioramaId: string) => Promise<void>;
};

export type FileStore = { inOrg: (orgId: string) => OrgFileStore };

export const streamStored = async (files: OrgFileStore, dioramaId: string, sha256: string) => {
  const stream = await files.stream(dioramaId, sha256);
  if (!stream) throw new Error(`File ${sha256} of diorama ${dioramaId} is missing from storage`);
  return stream;
};
