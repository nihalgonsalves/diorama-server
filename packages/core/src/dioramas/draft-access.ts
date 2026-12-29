import type { Principal } from "../auth/principal.ts";
import { hashSecret } from "../crypto/secrets.ts";

import type { DioramaService } from "./diorama-service.ts";
import type { DraftStore } from "./draft-store.ts";
import type { StreamedFile } from "./service/drafting.ts";

export const createDraftAccess = ({
  drafts,
  dioramasFor,
}: {
  drafts: DraftStore;
  dioramasFor: (principal: Principal) => DioramaService;
}) => ({
  resolve: async (draftId: string, token: string) => {
    const resolved = await drafts.resolveToken(hashSecret(token));
    if (resolved?.draft.id !== draftId) return undefined;
    const { draft, principal } = resolved;
    const dioramas = dioramasFor(principal);
    return {
      put: async (file: StreamedFile) => dioramas.putDraftFile(draft, file),
      putArchive: async (archive: ReadableStream<Uint8Array>) =>
        dioramas.putDraftArchive(draft, archive),
      read: async (path: string) => dioramas.readDraftFile(draft, path),
      remove: async (path: string) => dioramas.removeDraftFile(draft, path),
    };
  },
});

export type DraftAccess = ReturnType<typeof createDraftAccess>;
