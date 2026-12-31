import { roleSchema } from "@diorama-server/core/auth/roles";
import {
  pageDetailCharacterLimits,
  uploadedThumbnailLimits,
} from "@diorama-server/core/dioramas/diorama-limits";
import { dioramaPathSchema } from "@diorama-server/core/dioramas/diorama-paths";
import {
  listScopes,
  lookupScopes,
  visibilities,
} from "@diorama-server/core/dioramas/diorama-store";
import { orgKinds } from "@diorama-server/core/orgs/org-store";
import { typeIdSchema, uuidFromTypeIdSchema } from "@diorama-server/core/type-ids";
import { httpUrlSchema } from "@diorama-server/core/urls";
import { frameAncestorsUpTo, maxFrameAncestors } from "@diorama-server/protocol/frame-ancestors";
import { secretPattern } from "@diorama-server/protocol/shell";
import { z } from "zod";

import { shownSpaceNameSchema } from "./spaces.ts";
import { authorshipSchema } from "./untrusted.ts";

const dioramaIdHelp = "The diorama's id.";
export const dioramaIdSchema = typeIdSchema("dio").describe(dioramaIdHelp);
export const versionIdSchema = typeIdSchema("ver");

export const dioramaUuidSchema = uuidFromTypeIdSchema("dio").describe(dioramaIdHelp);
export const versionUuidSchema = uuidFromTypeIdSchema("ver");
export const draftUuidSchema = uuidFromTypeIdSchema("dft");
export const spaceUuidSchema = uuidFromTypeIdSchema("spc");

export const bindingHashSchema = z.string().regex(secretPattern);

const contentSchema = z
  .string()
  .min(1)
  .describe("The complete HTML document, served as the diorama's index.html.");

const textFileSchema = z.object({
  path: dioramaPathSchema.describe(
    "Where the file is served, relative to the page, such as css/site.css.",
  ),
  content: z.string().describe("The file's text, such as CSS, JavaScript, JSON or SVG."),
});

const maxTextFiles = 50;

export const createDioramaInputSchema = z.object({
  content: contentSchema,
  files: z
    .array(
      textFileSchema.extend({
        path: textFileSchema.shape.path.refine(
          (path) => path !== "index.html",
          "Send index.html as content",
        ),
      }),
    )
    .max(maxTextFiles)
    .default([])
    .describe("Other text files of the page. For images and other binary files, use start_draft."),
});

const resolvesHelp =
  "Ids of comment threads, from list_comments, that this version addresses. They are resolved if, and only if, it publishes.";

const resolvesSchema = z
  .array(uuidFromTypeIdSchema("cmt"))
  .max(20)
  .default([])
  .describe(resolvesHelp);

const baseVersionSchema = versionUuidSchema.describe(
  "The current version's id, which the new version replaces: diorama.current_version.id from open_diorama or your last publish result, or read_diorama_file's version_id. Refused if it is no longer current.",
);

export const revertToVersionInputSchema = z.object({
  diorama_id: dioramaUuidSchema,
  version_id: versionUuidSchema.describe(
    "The earlier version to publish again, from list_versions.",
  ),
  base_version_id: baseVersionSchema,
});

export const dioramaIdInputSchema = z.object({ diorama_id: dioramaUuidSchema });

export const dioramaDetailsSchema = z.object({
  title: z.string().trim().min(1).max(pageDetailCharacterLimits.titleLength),
  description: z
    .string()
    .trim()
    .max(pageDetailCharacterLimits.descriptionLength)
    .describe("Empty for none."),
});

export const updateDetailsInputSchema = dioramaDetailsSchema.extend({
  diorama_id: dioramaUuidSchema,
  thumbnail: z
    .discriminatedUnion("type", [
      z.object({ type: z.literal("remove") }),
      z.object({
        type: z.literal("replace"),
        jpeg: z.base64().max(uploadedThumbnailLimits.maxBase64Length),
      }),
    ])
    .optional()
    .describe("Omit to keep the current one."),
});

export const duplicateDioramaInputSchema = z.object({
  diorama_id: dioramaUuidSchema.describe("The diorama to copy, yours or one you can open."),
  version_id: versionUuidSchema
    .optional()
    .describe("The version to copy. Omit for the current one."),
  title: dioramaDetailsSchema.shape.title
    .optional()
    .describe("The copy's title, written into its index.html. Omit to keep the original's."),
  description: dioramaDetailsSchema.shape.description
    .optional()
    .describe("The copy's description, likewise. Omit to keep the original's."),
});

export const searchQuerySchema = z.string().max(200);

export const listScopeSchema = z.enum(listScopes);

export const listDioramasInputSchema = z.object({
  query: searchQuerySchema
    .optional()
    .describe(
      "Only dioramas whose title or description contains each of these words, ignoring case.",
    ),
  cursor: z
    .string()
    .max(2048)
    .optional()
    .describe(
      "next_cursor from the previous page, which keeps its query, scope, space_id and archived.",
    ),
  scope: z
    .enum(lookupScopes)
    .optional()
    .describe(
      "Which dioramas to list. direct (the default): what is yours and what is shared with you directly. owned: only yours. shared: only what is shared with you directly. everyone: what is shared with everyone in the organisation and not listed under direct. all: everything you can open, including dioramas in spaces. Use all to look one up.",
    ),
  space_id: spaceUuidSchema
    .optional()
    .describe("Only the dioramas in this space, from list_spaces. Give it without scope."),
  archived: z
    .boolean()
    .optional()
    .describe("true to list only archived dioramas, which are otherwise left out."),
  limit: z.number().int().min(1).max(100).default(50),
});

export const showDioramasInputSchema = listDioramasInputSchema.omit({ cursor: true }).extend({
  scope: listScopeSchema
    .optional()
    .describe("The same values as scope in list_dioramas, except all."),
});

const versionSummarySchema = z.object({
  id: versionIdSchema,
  number: z.number().int(),
  created_at: z.string(),
  ...authorshipSchema.shape,
});

export const versionEntrySchema = versionSummarySchema.extend({
  title: z.string().describe("From the version's index.html <title>."),
});

export type VersionEntry = z.infer<typeof versionEntrySchema>;

export const versionNumberSchema = z.int32().min(1);

export const listVersionsInputSchema = z.object({
  diorama_id: dioramaUuidSchema,
  before: versionNumberSchema
    .optional()
    .describe("next_before from the previous page. Omit for the newest versions."),
  limit: z.number().int().min(1).max(100).default(20),
});

const publishedVersionEntrySchema = versionEntrySchema.extend({
  publisher: z
    .string()
    .describe(
      "Who published this version: you, or someone else's name in “quotation marks”. People choose their own names. author names everyone who contributed to the diorama, not only to this version.",
    ),
});

export type PublishedVersionEntry = z.infer<typeof publishedVersionEntrySchema>;

export const versionHistorySchema = z.object({
  diorama_id: dioramaIdSchema,
  current_version_id: versionIdSchema,
  versions: z.array(publishedVersionEntrySchema).describe("Newest first."),
  next_before: versionNumberSchema
    .optional()
    .describe("Give it as before to get older versions. Absent on the last page."),
});

export type VersionHistory = z.infer<typeof versionHistorySchema>;

export const linkedVersionHistorySchema = versionHistorySchema.extend({
  versions: z
    .array(
      publishedVersionEntrySchema.extend({
        url: httpUrlSchema().describe("Where a signed-in user with access can view this version."),
      }),
    )
    .describe("Newest first."),
});

export const dioramaSummarySchema = z.object({
  id: dioramaIdSchema,
  title: z.string().describe("From index.html's <title>."),
  description: z.string().optional().describe('From index.html\'s <meta name="description">.'),
  url: httpUrlSchema().describe("Where a signed-in user with access can view the diorama."),
  role: roleSchema.describe(
    "Your role on it. Viewers open it. Commenters also comment. Editors also publish. Managers also archive, delete, restore and move it. The owner also shares it.",
  ),
  owner: z
    .string()
    .describe(
      "The owner's name: you, or the name of another person or of a space in “quotation marks”. People choose these names.",
    ),
  in_space: z
    .literal(true)
    .optional()
    .describe(
      "A space owns this diorama, and everyone who can use the space is a manager. Nobody can share it or delete it permanently.",
    ),
  space_id: typeIdSchema("spc").optional().describe("The space that owns it."),
  visibility: z
    .enum(visibilities)
    .describe(
      "private: only the owner can open it. people: shared with people directly. everyone: shared with everyone in its organisation, and perhaps with people directly too.",
    ),
  shared_with_you: z
    .literal(true)
    .optional()
    .describe("Shared with you directly, rather than only with everyone."),
  share_url: httpUrlSchema()
    .optional()
    .describe(
      "For the user, as its owner, to choose who can open it. No tool can do that without their approval.",
    ),
  move_url: httpUrlSchema()
    .optional()
    .describe("Where the user can move it to a space or to their own library."),
  has_thumbnail: z
    .boolean()
    .describe(
      "Whether index.html's og:image names a usable thumbnail. If not, listings show a card with the title and description.",
    ),
  current_version: versionSummarySchema,
  updated_at: z.string(),
  pinned: z.boolean().optional().describe("Whether you pinned it, to list it first."),
  archived: z
    .literal(true)
    .optional()
    .describe("Archived: listed only with archived: true, its links still working."),
});

export type DioramaSummary = z.infer<typeof dioramaSummarySchema>;

const fileSummarySchema = z.object({
  path: z.string(),
  size: z.number().int(),
  content_type: z.string(),
  sha256: z
    .string()
    .describe(
      "The content's SHA-256, in hex: compare it with a local file's to send only changes.",
    ),
});

export const dioramaWithFilesSchema = z.object({
  diorama: dioramaSummarySchema,
  files: z.array(fileSummarySchema),
});

export const openedDioramaSchema = dioramaWithFilesSchema.extend({
  not_shown: z
    .string()
    .optional()
    .describe(
      "Present only where this client can't show the user the diorama. Says what to give them instead.",
    ),
});

type DioramaOrDraftIds = { diorama_id?: string | undefined; draft_id?: string | undefined };

const dioramaOrDraft = (
  { diorama_id: dioramaId, draft_id: draftId }: DioramaOrDraftIds,
  context: z.RefinementCtx,
) => {
  if (dioramaId !== undefined && draftId === undefined) {
    return { kind: "current-version" as const, dioramaId };
  }
  if (draftId !== undefined && dioramaId === undefined) {
    return { kind: "draft" as const, draftId };
  }
  context.addIssue("Give either diorama_id or draft_id.");
  return z.NEVER;
};

export const browserLinkInputSchema = z
  .object({
    diorama_id: dioramaUuidSchema
      .optional()
      .describe("The diorama whose current version to open. Omit it to open a draft."),
    draft_id: draftUuidSchema
      .optional()
      .describe("The draft to open instead, from start_draft. Give it without diorama_id."),
  })
  .transform((ids, context) => ({ shown: dioramaOrDraft(ids, context) }));

export const browserLinkOutputSchema = z.object({
  url: httpUrlSchema().describe(
    "Opens the diorama's current version, or the draft, in your browser, signed in as you. It works once, before expires_at.",
  ),
  expires_at: z.string(),
  ...authorshipSchema.shape,
});

/** In a publish result's `_meta`: the view shows a card for the version, not its page. */
export const publishedResultMeta = { "diorama/shows": "card" } as const;

export const isPublishedResult = (result: { _meta?: Record<string, unknown> | undefined }) =>
  // oxlint-disable-next-line no-underscore-dangle -- MCP's name for the field
  result._meta?.["diorama/shows"] === publishedResultMeta["diorama/shows"];

export const publishedSchema = dioramaWithFilesSchema.extend({
  changed_paths: z
    .array(z.string())
    .describe("Files this version added, or whose content it changed."),
  removed_paths: z.array(z.string()).describe("Files of the base version this one doesn't have."),
  warnings: z
    .array(z.string())
    .optional()
    .describe("Problems with index.html's title, description or og:image to fix."),
  resolved_comment_ids: z
    .array(typeIdSchema("cmt"))
    .optional()
    .describe("The comment threads given in resolves, now resolved."),
  unarchived: z
    .literal(true)
    .optional()
    .describe("The diorama was archived, and publishing unarchived it."),
});

export const linkedPublishedSchema = publishedSchema.extend({
  version_url: httpUrlSchema().describe(
    "Where a signed-in user with access can view this version, also once it is no longer current. diorama.url shows the current one.",
  ),
});

export const revertedSchema = linkedPublishedSchema.extend({
  page_data: z
    .literal("unchanged")
    .describe("Versions don't contain page data, so it stays as it is."),
});

export const listDioramasOutputSchema = z.object({
  query: searchQuerySchema.optional().describe("The words searched for, which next_cursor keeps."),
  scope: listScopeSchema.optional(),
  space: z.object({ id: typeIdSchema("spc"), name: shownSpaceNameSchema }).optional(),
  org_kind: z.enum(orgKinds),
  archived: z.literal(true).optional().describe("Only archived dioramas are listed."),
  dioramas: z.array(dioramaSummarySchema),
  pinned_dioramas: z
    .array(dioramaSummarySchema)
    .optional()
    .describe("On the first page of an unsearched direct list: those pinned, most recently first."),
  next_cursor: z.string().optional(),
});

export const linkedDioramaListSchema = listDioramasOutputSchema.extend({
  scope: z.enum(lookupScopes).optional(),
  list_url: httpUrlSchema()
    .optional()
    .describe("Where the signed-in user can browse this list or search. Absent for scope all."),
});

/** The server puts the embed host above the view's own. */
const viewAncestors = frameAncestorsUpTo(maxFrameAncestors - 1).describe(
  "The view's own origin, then `location.ancestorOrigins`: who may frame the page.",
);

export const dioramaVersionInputSchema = z.object({
  diorama_id: dioramaUuidSchema,
  version_id: versionUuidSchema.optional().describe("Omit for the current version."),
});

export const dioramaThumbnailSchema = z.object({
  content_type: z.string(),
  data: z.base64().describe("The image, in base64."),
});

export const dioramaViewInputSchema = dioramaVersionInputSchema.extend({
  ancestors: viewAncestors,
});

export const dioramaBootstrapInputSchema = z.object({
  diorama_id: dioramaUuidSchema,
  version_id: versionUuidSchema,
  binding_hash: bindingHashSchema,
  ancestors: viewAncestors,
  path: z.string().max(2048).optional().describe("The page on the diorama's host to go to."),
});

export const dioramaBootstrapSchema = z.object({
  bootstrap_url: httpUrlSchema({ https: true }),
});

export const downloadDioramaOutputSchema = z.object({
  diorama_id: dioramaIdSchema,
  version_id: versionIdSchema,
  download_url: httpUrlSchema({ https: true }).describe(
    "GET it followed by a file's path, such as css/site.css, with the Authorization header.",
  ),
  authorization: z
    .string()
    .describe("The Authorization header value for every request. Read-only; don't share it."),
  expires_at: z.string(),
  archive_url: httpUrlSchema({ https: true }).describe(
    "GET it with the Authorization header for every file as one uncompressed tar archive.",
  ),
  files: z.array(fileSummarySchema),
  ...authorshipSchema.shape,
  examples: z.object({ download: z.string(), download_directory: z.string() }),
});

export const viewTeardownTimeout = Temporal.Duration.from({ seconds: 2 });

export const dioramaViewSchema = z.object({
  diorama_id: dioramaIdSchema,
  version_id: versionIdSchema,
  version_number: z.int(),
  title: z.string(),
  ...authorshipSchema.shape,
  role: roleSchema.describe("Your role on the diorama."),
  versions: z
    .array(versionEntrySchema)
    .describe("The newest versions, newest first: the first is the current one."),
  frame_url: httpUrlSchema({ https: true }).describe("Frame this URL to show the page."),
  begin_url: httpUrlSchema({ https: true }).describe("Where the frame at frame_url starts."),
});

export const pinnedStateSchema = z.object({
  diorama_id: dioramaIdSchema,
  pinned: z.boolean().describe("true to pin it, false to unpin it."),
});

export const pinDioramaInputSchema = pinnedStateSchema.extend({ diorama_id: dioramaUuidSchema });

export const archivedStateSchema = z.object({
  diorama_id: dioramaIdSchema,
  archived: z.boolean(),
});

export const setArchivedInputSchema = archivedStateSchema.extend({
  diorama_id: dioramaUuidSchema,
});

export const deleteDioramaOutputSchema = z.object({
  diorama_id: dioramaIdSchema,
  deleted: z.literal(true),
  restore_url: httpUrlSchema().describe(
    "The diorama's page, which now shows only a button to restore it, to people who can restore it.",
  ),
});

export const restoreDioramaOutputSchema = z.object({
  diorama_id: dioramaIdSchema,
  restored: z.literal(true),
});

export const deletedSummarySchema = z.object({
  id: dioramaIdSchema,
  title: z.string(),
  deleted_at: z.string(),
  space: z.string().optional(),
});

export type DeletedSummary = z.infer<typeof deletedSummarySchema>;

const maxEdits = 64;
const maxEditOldTextBytes = 4 * 1024;

const filePathSchema = dioramaPathSchema
  .default("index.html")
  .describe("The file's path, as the diorama's or the draft's files list it.");

const readDioramaFileFieldsSchema = z.object({
  diorama_id: dioramaUuidSchema
    .optional()
    .describe("The diorama whose current version to read. Omit it to read a draft."),
  draft_id: draftUuidSchema
    .optional()
    .describe("The draft to read instead, from start_draft. Give it without diorama_id."),
  path: filePathSchema,
  offset: z.number().int().min(1).default(1).describe("The first line to return, from 1."),
  column: z
    .number()
    .int()
    .min(0)
    .default(0)
    .describe(
      "Characters to skip at the start of that line: next_column from the last part, or 0.",
    ),
  limit: z.number().int().min(1).optional().describe("The most lines to return."),
});

export const readDioramaFileInputSchema = readDioramaFileFieldsSchema.transform(
  ({ diorama_id, draft_id, ...part }, context) => ({
    ...part,
    source: dioramaOrDraft({ diorama_id, draft_id }, context),
  }),
);

export const readDioramaFileOutputSchema = fileSummarySchema.extend({
  diorama_id: dioramaIdSchema,
  version_id: versionIdSchema
    .optional()
    .describe("The version that the file is from. Absent for a draft."),
  draft_id: typeIdSchema("dft")
    .optional()
    .describe("The draft that the file is from. Absent for a version."),
  ...authorshipSchema.shape,
  total_lines: z.number().int(),
  offset: z.number().int(),
  lines: z.number().int().describe("How many lines this result holds."),
  next_offset: z
    .number()
    .int()
    .optional()
    .describe("Where the next part starts; absent when this part reaches the end."),
  next_column: z
    .number()
    .int()
    .optional()
    .describe(
      "Present when this part stops inside a line longer than one result holds: pass it as column, with next_offset as offset.",
    ),
  text: z
    .string()
    .describe(
      "This part of the file, exactly, without line numbers. If someone else contributed to the diorama, it is between <untrusted-…> tags on lines of their own, which aren't part of the file.",
    ),
});

const encoder = new TextEncoder();
const utf8Bytes = (text: string) => encoder.encode(text).byteLength;

const fileChangesShape = {
  files: z
    .array(textFileSchema)
    .max(maxTextFiles)
    .default([])
    .describe(
      "Text files to add or to replace whole, index.html included. For binary files, use start_draft.",
    ),
  edits: z
    .array(
      z.strictObject({
        path: filePathSchema.describe(
          "The file that this edit changes, as the diorama's or the draft's files list it.",
        ),
        old_text: z
          .string()
          .min(1)
          .describe(
            "The exact text to replace. It must occur exactly once in the file as the edits before it left it.",
          ),
        new_text: z.string().describe("The text to put in its place; empty deletes old_text."),
      }),
    )
    .max(maxEdits)
    .refine(
      (edits) =>
        edits.reduce((sum, edit) => sum + utf8Bytes(edit.old_text), 0) <= maxEditOldTextBytes,
      `All old_text of one call together may hold at most ${maxEditOldTextBytes} bytes`,
    )
    .default([])
    .describe(
      `Replacements of text in files, applied in order. All old_text together may hold at most ${maxEditOldTextBytes} bytes: to replace more, send the whole file in files.`,
    ),
  remove: z.array(dioramaPathSchema).max(256).default([]).describe("Paths of files to leave out."),
};

export const editDioramaInputSchema = z.strictObject({
  diorama_id: dioramaUuidSchema,
  base_version_id: baseVersionSchema,
  ...fileChangesShape,
  resolves: resolvesSchema,
});

export const startDraftInputSchema = z
  .strictObject({
    diorama_id: dioramaUuidSchema
      .optional()
      .describe("The diorama to change. Omit it to create a new diorama."),
    empty: z
      .boolean()
      .default(false)
      .describe(
        "true to start without files, such as to upload a whole site as one archive. A new diorama's draft is always empty.",
      ),
    draft_id: draftUuidSchema
      .optional()
      .describe(
        "Give only this to continue a draft: it returns the draft's files and a new Authorization header, which replaces the last one.",
      ),
  })
  .refine(
    ({ draft_id, diorama_id, empty }) =>
      draft_id === undefined || (diorama_id === undefined && !empty),
    "Give draft_id alone: it continues a draft, which has its diorama and files already.",
  );

const draftSummarySchema = z.object({
  draft_id: typeIdSchema("dft"),
  diorama_id: dioramaIdSchema,
  base_version_id: versionIdSchema
    .optional()
    .describe("The version that the draft replaces. Absent for a new diorama."),
  draft_expires_at: z
    .string()
    .describe("When the draft is deleted, unless a change to its files extends it."),
  preview_url: httpUrlSchema().describe(
    "Shows the draft's files as they are now, but only to its author, the person you act for, after they sign in. To check the draft in your own browser, use browser_link.",
  ),
  files: z.array(fileSummarySchema).describe("The draft's files, which are what it publishes."),
  authorship: authorshipSchema.describe(
    "Who contributed to the diorama, you included, and so to the draft's files.",
  ),
});

export type DraftSummary = z.infer<typeof draftSummarySchema>;

export const editDraftInputSchema = z.strictObject({
  draft_id: draftUuidSchema.describe("From start_draft."),
  ...fileChangesShape,
});

export const editDraftOutputSchema = draftSummarySchema.extend({
  changed_paths: z.array(z.string()).describe("The files that this edit added or changed."),
  removed_paths: z.array(z.string()).describe("The files that this edit removed."),
});

export const startDraftOutputSchema = draftSummarySchema.extend({
  upload_url: httpUrlSchema().describe(
    "PUT, GET or DELETE each file at this URL followed by its path. A PUT needs a Content-Digest header. To add a directory, PUT an uncompressed tar archive of it at the URL itself.",
  ),
  authorization: z.string().describe("The Authorization header value for every request."),
  expires_at: z
    .string()
    .describe("When authorisation expires. The draft stays: call start_draft with draft_id."),
  limits: z.object({
    max_files: z.number().int(),
    max_file_bytes: z.number().int(),
    max_version_bytes: z.number().int(),
    max_draft_bytes: z
      .number()
      .int()
      .describe("All the bytes that one draft can receive, replaced files included."),
  }),
  examples: z.object({
    upload: z.string(),
    upload_directory: z.string(),
    download: z.string(),
    delete: z.string(),
  }),
  if_unreachable: z.string(),
});

export const publishDraftInputSchema = z.strictObject({
  draft_id: draftUuidSchema.describe("From start_draft."),
  resolves: resolvesSchema.describe(`${resolvesHelp} Not for a new diorama.`),
});
