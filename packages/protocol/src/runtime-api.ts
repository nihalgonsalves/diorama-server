/**
 * The page runtime, as pages see it: the content host adds it to every page, and it sets the global
 * `diorama`.
 */

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

/** A document's fields. Queries filter and sort on top-level fields only. */
export type DocumentData = Record<string, JsonValue>;

/** Each role includes the ones before it. */
export type Role = "viewer" | "commenter" | "editor" | "owner";

export type DataErrorCode =
  | "conflict"
  | "forbidden"
  | "too-large"
  | "quota-exceeded"
  | "rate-limited"
  | "invalid"
  | "unavailable";

export type DataError = Error & {
  readonly name: "DataError";
  readonly code: DataErrorCode;
  readonly path: string | undefined;
  /** On a conflict: the document's version now, or `null` if it doesn't exist. */
  readonly currentVersion: number | null | undefined;
};

/** People choose their own `name`: show it as text, not HTML. It is `null` if they have none or their account is gone. */
export type Person = { readonly id: string; readonly name: string | null };

export type DocumentSnapshot = {
  readonly path: string;
  readonly id: string;
  readonly exists: boolean;
  readonly data: DocumentData | null;
  /** Pass as `ifVersion` to change what this snapshot shows; `null` if the document doesn't exist. */
  readonly version: number | null;
  /** `null` if the document doesn't exist. */
  readonly createdBy: Person | null;
  readonly updatedBy: Person | null;
  /** Times by the server's clock, as `toISOString()` writes them, or `null` if the document doesn't exist. */
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
};

export type QuerySnapshot = {
  readonly docs: DocumentSnapshot[];
  readonly size: number;
  readonly empty: boolean;
  /** Whether the limit or the size of the answer left out documents that match. */
  readonly hasMore: boolean;
};

/** The version the write gave every document it changed. */
export type WriteResult = { readonly version: number };

export type Readable<Snapshot> = {
  get: () => Promise<Snapshot>;
  /**
   * Calls `next` with the current state, then after every change by anyone, until the returned
   * function is called. `onError` is called if it stops for good; brief disconnects reconnect.
   */
  onSnapshot: (
    next: (snapshot: Snapshot) => void,
    onError?: (error: DataError) => void,
  ) => () => void;
};

/** `ifVersion` is the version the write replaces, from the last snapshot or write result. */
export type DocumentReference = Readable<DocumentSnapshot> & {
  readonly path: string;
  readonly id: string;
  /** Replaces the whole document; `ifVersion: null` creates it. */
  set: (data: DocumentData, options: { ifVersion: number | null }) => Promise<WriteResult>;
  /** Replaces the given top-level fields of a document that exists. */
  update: (fields: DocumentData, options: { ifVersion: number }) => Promise<WriteResult>;
  delete: (options: { ifVersion: number }) => Promise<WriteResult>;
};

export type Scalar = string | number | boolean | null;

export type FilterOperator = "==" | "!=" | "<" | "<=" | ">" | ">=" | "array-contains" | "in";

/** `field` is a top-level field, or `$createdAt` or `$updatedAt`, whose filters take ISO 8601 times. */
export type Query = Readable<QuerySnapshot> & {
  where: (field: string, op: FilterOperator, value: Scalar | Scalar[]) => Query;
  orderBy: (field: string, direction?: "asc" | "desc") => Query;
  limit: (count: number) => Query;
};

export type CollectionReference = Query & {
  readonly path: string;
  readonly id: string;
  /** A new random id if none is given. */
  doc: (id?: string) => DocumentReference;
};

/** Writes applied all together or not at all, each at most once per document. */
export type WriteBatch = {
  set: (
    ref: DocumentReference,
    data: DocumentData,
    options: { ifVersion: number | null },
  ) => WriteBatch;
  update: (
    ref: DocumentReference,
    fields: DocumentData,
    options: { ifVersion: number },
  ) => WriteBatch;
  delete: (ref: DocumentReference, options: { ifVersion: number }) => WriteBatch;
  commit: () => Promise<WriteResult>;
};

export type DataClient = {
  /** The viewer. `data/users/{user.id}/…` is theirs alone. */
  readonly user: Person & { readonly role: Role };
  doc: (path: string) => DocumentReference;
  collection: (path: string) => CollectionReference;
  batch: () => WriteBatch;
};

export type Capabilities = {
  /** The browser doesn't say if it blocked a link, so there it always resolves to "opened". */
  link: { open: (url: string) => Promise<"opened" | "refused"> };
  /** Resolves to "refused" if the person or the chat refuses the message. */
  "model.message": { send: (text: string) => Promise<"sent" | "refused"> };
  "model.context": { set: (text: string) => Promise<void> };
  /**
   * In chats, resolves to "saved", or to "refused" if the chat refuses or the person cancels. In the
   * browser, resolves to "started", because the browser doesn't say if it saved the file. Saves a
   * string as UTF-8 text. `type` defaults to the Blob's own.
   */
  download: {
    save: (file: {
      name: string;
      content: string | Blob;
      type?: string;
    }) => Promise<"saved" | "refused" | "started">;
  };
  /** Shared by everyone who can open the diorama, in the browser and in chats. */
  data: DataClient;
};

export type DioramaRuntime = {
  /**
   * `null` where the capability isn't offered here, or its name is unknown. `data` can reject with a
   * `DataError`, for example if it can't reach the server. Call it again to try again.
   */
  use: <Name extends keyof Capabilities>(name: Name) => Promise<Capabilities[Name] | null>;
  /** Awaited before a chat removes the page; the browser never calls it. */
  onteardown?: (() => unknown) | undefined;
};

declare global {
  var diorama: DioramaRuntime;
}
