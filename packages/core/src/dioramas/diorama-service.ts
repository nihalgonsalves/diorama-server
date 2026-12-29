import type { Principal } from "../auth/principal.ts";
import type { ChangeFeed } from "../changes/change-feed.ts";
import type { CommentStore } from "../comments/comment-store.ts";
import type { FileStore } from "../content/file-store.ts";

import type { DioramaStore } from "./diorama-store.ts";
import type { DraftStore } from "./draft-store.ts";
import { createAccessLookup } from "./service/access-lookup.ts";
import { createDrafting } from "./service/drafting.ts";
import { createLibrary } from "./service/library.ts";
import { createPublishing } from "./service/publishing.ts";
import { createReading } from "./service/reading.ts";
import { createStoredFiles } from "./service/stored-files.ts";

export const createDioramaService = ({
  dioramas,
  files: fileStore,
  drafts,
  comments,
  changes,
}: {
  dioramas: DioramaStore;
  files: FileStore;
  drafts: DraftStore;
  comments: CommentStore;
  changes: ChangeFeed;
}) => {
  // Outside the function for each person: its concurrency limits hold across requests.
  const draftingFor = createDrafting(drafts);

  return (principal: Principal) => {
    const files = fileStore.inOrg(principal.orgId);
    const accessLookup = createAccessLookup(dioramas, principal);
    const storedFiles = createStoredFiles(files);
    const { publishHeldDraft, reservePublish, ...publishing } = createPublishing({
      principal,
      dioramas,
      comments,
      accessLookup,
      storedFiles,
    });
    return {
      ...publishing,
      ...draftingFor({
        principal,
        dioramas,
        files,
        accessLookup,
        storedFiles,
        publishHeldDraft,
        reservePublish,
      }),
      ...createReading({ dioramas, files, changes, accessLookup, storedFiles }),
      ...createLibrary({ principal, dioramas, files, accessLookup }),
    };
  };
};

export type DioramaService = ReturnType<ReturnType<typeof createDioramaService>>;
