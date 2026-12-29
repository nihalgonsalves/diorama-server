import type { OrgMember } from "@diorama-server/core/auth/principal";
import type { PublishResult } from "@diorama-server/core/dioramas/service/publishing";
import { typeId } from "@diorama-server/core/type-ids";
import type { z } from "zod";

import type { Config } from "../../config.ts";
import { linkedPublishedSchema, publishedResultMeta } from "../../shared/diorama-tools.ts";
import { versionUrlFor } from "../app-url.ts";
import { dioramaWithFilesFor } from "../summaries.ts";
import { failed, refused, succeeded } from "../tool-results.ts";

type Published = Extract<PublishResult, { outcome: "published" }>;
type PublishFailure = Exclude<PublishResult, Published>;

export const publishFailure = (
  result: PublishFailure,
  onConflict = "Open the diorama again before publishing.",
) => {
  if (result.outcome === "conflict") {
    return failed(
      `The base version is no longer current: the current version is ${typeId("ver", result.currentVersionId)}. ${onConflict}`,
    );
  }
  if (result.outcome === "invalid") return failed(result.message);
  return refused(result);
};

export const publishResultsFor = (config: Config, principal: OrgMember) => {
  const withFiles = dioramaWithFilesFor(config, principal);
  const versionUrl = versionUrlFor(config, principal);

  const publishedOutput = (result: Published): z.infer<typeof linkedPublishedSchema> => {
    const opened = withFiles(result);
    return {
      ...opened,
      version_url: versionUrl(opened.diorama.id, opened.diorama.current_version.id),
      changed_paths: result.changedPaths.toSorted(),
      removed_paths: result.removedPaths.toSorted(),
      ...(result.warnings.length === 0 ? {} : { warnings: result.warnings }),
      ...(result.resolvedCommentIds.length === 0
        ? {}
        : { resolved_comment_ids: result.resolvedCommentIds.map((id) => typeId("cmt", id)) }),
      ...(result.unarchived ? { unarchived: true } : {}),
    };
  };

  const publishResult = (result: PublishResult, onConflict?: string) =>
    result.outcome === "published"
      ? { ...succeeded(linkedPublishedSchema, publishedOutput(result)), _meta: publishedResultMeta }
      : publishFailure(result, onConflict);

  return { publishedOutput, publishResult };
};
