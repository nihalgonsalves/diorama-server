import { roleOn } from "@diorama-server/core/auth/authorization";
import { roleAllows } from "@diorama-server/core/auth/diorama-actions";
import { displayName, inQuotes } from "@diorama-server/core/auth/display-names";
import type { OrgMember, Principal } from "@diorama-server/core/auth/principal";
import type { Role } from "@diorama-server/core/auth/roles";
import type { DioramaComments } from "@diorama-server/core/comments/comment-service";
import type { StoredComment } from "@diorama-server/core/comments/comment-store";
import { byPath } from "@diorama-server/core/dioramas/diorama-paths";
import type {
  DioramaForMember,
  DioramaVersion,
  Contributor,
  DeletedDiorama,
  PublishedVersion,
  VersionFile,
} from "@diorama-server/core/dioramas/diorama-store";
import { displayTitle } from "@diorama-server/core/dioramas/page-metadata";
import { viewerPath } from "@diorama-server/core/orgs/org-paths";
import { typeId } from "@diorama-server/core/type-ids";
import type { z } from "zod";

import type { Config } from "../config.ts";
import type { CommentList, Reply } from "../shared/comments.ts";
import type {
  DioramaSummary,
  dioramaWithFilesSchema,
  DeletedSummary,
  VersionEntry,
  VersionHistory,
} from "../shared/diorama-tools.ts";
import { countOf, listFormat } from "../shared/locale.ts";
import type { memberSummarySchema } from "../shared/member.ts";
import { moveHash, shareHash } from "../shared/share-hash.ts";
import { type Authorship, unknownAuthor } from "../shared/untrusted.ts";

import { appUrl } from "./app-url.ts";

const maxNamed = 3;

const labelOf = (name: string | undefined) => displayName(name ?? null) ?? unknownAuthor.author;

/** In quotes, so that nobody can call themselves “you” and pass for the viewer. */
const quotedLabelOf = ({ name }: Contributor) => {
  const label = labelOf(name);
  return label === unknownAuthor.author ? label : inQuotes(label);
};

export const authorshipFor = (
  viewer: Principal,
  contributors: readonly Contributor[],
): Authorship => {
  const others = contributors.filter(({ id }) => id !== viewer.id);
  const viewerAsContributor = contributors.find(({ id }) => id === viewer.id);
  if (others.length === 0) {
    return viewerAsContributor
      ? { author: labelOf(viewerAsContributor.name), mine: true }
      : unknownAuthor;
  }
  const unnamed = others.length - maxNamed;
  return {
    author: listFormat.format([
      ...others.slice(0, maxNamed).map(quotedLabelOf),
      ...(unnamed > 0 ? [countOf(unnamed, { one: "other person", other: "other people" })] : []),
      ...(viewerAsContributor ? ["you"] : []),
    ]),
    mine: false,
  };
};

export const draftAuthorshipFor = (
  viewer: OrgMember,
  diorama: DioramaForMember | undefined,
): Authorship => {
  const contributors = diorama?.currentVersion.contentContributors ?? [];
  if (diorama && contributors.length === 0) return unknownAuthor;
  return authorshipFor(viewer, [
    ...contributors.filter(({ id }) => id !== viewer.id),
    { id: viewer.id, name: viewer.name ?? viewer.email },
  ]);
};

export const personLabelFor = (viewer: Principal, person: Contributor) =>
  person.id === viewer.id
    ? "you"
    : person.name === undefined
      ? "someone without a name"
      : quotedLabelOf(person);

export const ownerLabelFor = (
  viewer: Principal,
  { owner, ownerName }: Pick<DioramaForMember, "owner" | "ownerName">,
) =>
  personLabelFor(viewer, {
    id: owner.type === "person" ? owner.userId : undefined,
    name: ownerName,
  });

const readerRole = (viewer: Principal, diorama: DioramaForMember) => {
  const role = roleOn(viewer, diorama);
  if (!role) throw new Error("Only readers get a diorama's summary");
  return role;
};

const versionSummary = (viewer: Principal, version: DioramaVersion) => ({
  id: typeId("ver", version.id),
  number: version.number,
  created_at: version.createdAt.toString(),
  ...authorshipFor(viewer, version.contentContributors),
});

export const summariseWith =
  (config: Config, viewer: Principal) =>
  (diorama: DioramaForMember): DioramaSummary => {
    const id = typeId("dio", diorama.id);
    const url = appUrl(config, viewerPath(diorama.orgSlug, id));
    const role = readerRole(viewer, diorama);
    return {
      id,
      title: displayTitle(diorama.currentVersion),
      ...(diorama.currentVersion.description === undefined
        ? {}
        : { description: diorama.currentVersion.description }),
      url,
      role,
      owner: ownerLabelFor(viewer, diorama),
      ...(diorama.owner.type === "space"
        ? { in_space: true, space_id: typeId("spc", diorama.owner.spaceId) }
        : {}),
      visibility: diorama.visibility,
      ...(diorama.hasOwnEntry ? { shared_with_you: true } : {}),
      ...(roleAllows(role, "share") ? { share_url: `${url}${shareHash}` } : {}),
      ...(roleAllows(role, "move") && diorama.orgKind === "team"
        ? { move_url: `${url}${moveHash}` }
        : {}),
      has_thumbnail: diorama.currentVersion.thumbnailPath !== undefined,
      current_version: versionSummary(viewer, diorama.currentVersion),
      updated_at: diorama.updatedAt.toString(),
      ...(diorama.pinned === undefined ? {} : { pinned: diorama.pinned }),
      ...(diorama.archived ? { archived: true } : {}),
    };
  };

export const memberSummary = (member: OrgMember): z.infer<typeof memberSummarySchema> => ({
  ...member,
  id: typeId("usr", member.id),
  orgId: typeId("org", member.orgId),
});

export const deletedSummary = (diorama: DeletedDiorama & DioramaForMember): DeletedSummary => ({
  id: typeId("dio", diorama.id),
  title: displayTitle(diorama.currentVersion),
  deleted_at: diorama.deletedAt.toString(),
  ...(diorama.owner.type === "space" ? { space: diorama.ownerName ?? "" } : {}),
});

export const versionEntryFor =
  (viewer: Principal) =>
  (version: DioramaVersion): VersionEntry => ({
    ...versionSummary(viewer, version),
    title: displayTitle(version),
  });

export const versionHistoryFor = (
  viewer: Principal,
  {
    diorama,
    versions,
    nextBefore,
  }: {
    diorama: DioramaForMember;
    versions: PublishedVersion[];
    nextBefore: number | undefined;
  },
): VersionHistory => {
  const versionEntry = versionEntryFor(viewer);
  return {
    diorama_id: typeId("dio", diorama.id),
    current_version_id: typeId("ver", diorama.currentVersion.id),
    versions: versions.map((version) => ({
      ...versionEntry(version),
      publisher: personLabelFor(viewer, version.publisher),
    })),
    ...(nextBefore === undefined ? {} : { next_before: nextBefore }),
  };
};

export type ViewedVersions = { role: Role; versions: DioramaVersion[] };

export const versionListFor = (viewer: Principal, { role, versions }: ViewedVersions) => ({
  role,
  versions: versions.map(versionEntryFor(viewer)),
});

export const fileSummary = (file: VersionFile) => ({
  path: file.path,
  size: file.size,
  content_type: file.contentType,
  sha256: file.sha256,
});

export const commentListFor = (
  viewer: Principal,
  { diorama, role, pageContributors, threads }: DioramaComments,
): CommentList => {
  const pageAuthorship = authorshipFor(viewer, pageContributors);
  const contentOf = (comment: StoredComment) =>
    comment.type === "deleted"
      ? { body: "", deleted: true as const, ...unknownAuthor }
      : {
          body: comment.body,
          author: labelOf(comment.author.name ?? comment.author.email),
          mine: comment.author.id === viewer.id,
          ...(comment.agent === undefined ? {} : { agent: comment.agent }),
          ...(comment.viaApp === undefined ? {} : { via_app: comment.viaApp }),
        };
  const toReply = (comment: StoredComment): Reply => ({
    id: typeId("cmt", comment.id),
    ...contentOf(comment),
    created_at: comment.createdAt.toString(),
  });

  return {
    diorama_id: typeId("dio", diorama.id),
    title: displayTitle(diorama.currentVersion),
    role,
    current_version: {
      id: typeId("ver", diorama.currentVersion.id),
      number: diorama.currentVersion.number,
      ...authorshipFor(viewer, diorama.currentVersion.contentContributors),
    },
    threads: threads.map((thread) => {
      const comment = toReply(thread);
      return {
        ...comment,
        version_id: typeId("ver", thread.versionId),
        version_number: thread.versionNumber,
        anchor: thread.anchor ?? null,
        // The page describes the target, and the commenter's client sends what it likes.
        anchor_authorship: comment.mine ? pageAuthorship : { author: comment.author, mine: false },
        resolved_at: thread.resolvedAt?.toString() ?? null,
        replies: thread.replies.map(toReply),
      };
    }),
  };
};

export const dioramaWithFilesFor = (config: Config, viewer: OrgMember) => {
  const summarise = summariseWith(config, viewer);
  return ({
    diorama,
    files,
  }: {
    diorama: DioramaForMember;
    files: VersionFile[];
  }): z.infer<typeof dioramaWithFilesSchema> => ({
    diorama: summarise(diorama),
    files: byPath(files).map(fileSummary),
  });
};
