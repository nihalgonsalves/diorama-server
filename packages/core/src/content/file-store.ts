import type { AuthorizedDiorama } from "../auth/authorization.ts";

export type StreamedPut = { outcome: "stored" } | { outcome: "mismatch" };

export type ByteRange = { firstByte: number; lastByte: number };

export const fileDeletionTimeout = Temporal.Duration.from({ seconds: 30 });

export type DioramaLocation = { orgId: string; dioramaId: string };

export const locationOf = ({
  id,
  orgId,
}: Pick<AuthorizedDiorama, "id" | "orgId">): DioramaLocation => ({ orgId, dioramaId: id });

/** Each object belongs to one diorama. Its key is the SHA-256 of its content, so writes are idempotent. */
export type FileStore = {
  put: (location: DioramaLocation, sha256: string, content: Uint8Array) => Promise<void>;
  /** Storage refuses the object unless the body has the `sha256` digest. */
  putStream: (
    location: DioramaLocation,
    sha256: string,
    body: ReadableStream<Uint8Array>,
    size: number,
  ) => Promise<StreamedPut>;
  stream: (
    location: DioramaLocation,
    sha256: string,
    range?: ByteRange,
  ) => Promise<ReadableStream<Uint8Array> | undefined>;
  copy: (from: DioramaLocation, to: DioramaLocation, sha256: string) => Promise<void>;
  /** Gives up after `fileDeletionTimeout`, before its deletion lease ends. */
  delete: (location: DioramaLocation, sha256: string) => Promise<void>;
  deleteDiorama: (location: DioramaLocation) => Promise<void>;
};

export const streamStored = async (files: FileStore, location: DioramaLocation, sha256: string) => {
  const stream = await files.stream(location, sha256);
  if (!stream) {
    throw new Error(`File ${sha256} of diorama ${location.dioramaId} is missing from storage`);
  }
  return stream;
};
