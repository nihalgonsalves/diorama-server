import { Dialog } from "@base-ui/react/dialog";
import type { TypeId } from "@diorama-server/core/type-ids";
import { ORPCError } from "@orpc/client";
import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { RotateCcw, X } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { css, cx } from "#styled-system/css";
import { hstack, vstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { dialogStyles } from "../../shared/dialog.ts";
import type { VersionEntry } from "../../shared/diorama-tools.ts";
import { ErrorMessage } from "../../shared/error-message.tsx";
import { focusRing } from "../../shared/focus-ring.ts";
import { iconStyle } from "../../shared/icon.ts";
import { timeAgo } from "../../shared/time-ago.ts";
import { Tooltip } from "../../shared/tooltip.tsx";
import { orpc } from "../api-client.ts";
import { refusalReason } from "../refusal-reason.ts";
import { notify } from "../toasts.tsx";

const insetFocusRing = {
  ...focusRing,
  outlineOffset: "[calc(var(--border-width-thick) * -1)]",
} as const;

const styles = {
  ...dialogStyles,
  header: hstack({ gap: "4", justify: "space-between", flexShrink: "0" }),
  title: css({ fontSize: "heading-sm", lineHeight: "heading-sm", fontWeight: "semibold" }),
  list: css({
    flexShrink: "1",
    minHeight: "[9rem]",
    overflowY: "auto",
    padding: "0",
    margin: "0",
    listStyle: "none",
  }),
  entry: css({
    display: "grid",
    gridTemplateColumns: "[auto minmax(0, 1fr)]",
    columnGap: "2",
  }),
  rail: css({
    position: "relative",
    width: "3",
    _before: {
      content: "''",
      position: "absolute",
      insetBlock: "0",
      insetInlineStart: "[calc(50% - var(--border-width-thick) / 2)]",
      width: "[var(--border-width-thick)]",
      background: "border-primary",
    },
    "li:first-child > &": { _before: { top: "4" } },
    "li:last-child > &": { _before: { bottom: "[calc(100% - token(spacing.4))]" } },
  }),
  dot: css({
    position: "absolute",
    top: "3",
    insetInline: "0",
    boxSizing: "border-box",
    width: "3",
    height: "3",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "background-primary",
    borderRadius: "full",
    background: "text-disabled",
    boxShadow: "[0 0 0 token(spacing.1) var(--color-background-primary)]",
    "[data-viewing] > * > &": {
      background:
        "[color-mix(in oklch, var(--color-background-brand), var(--color-text-on-brand) 35%)]",
    },
  }),
  card: css({
    borderRadius: "lg",
    _hover: { background: "background-secondary" },
    "[data-confirming] > &": { background: "background-secondary" },
  }),
  row: hstack({ gap: "0", paddingInlineEnd: "1" }),
  version: vstack({
    flex: "1",
    alignItems: "flex-start",
    gap: "0",
    minWidth: "0",
    paddingBlock: "2",
    paddingInline: "3",
    borderStyle: "none",
    borderRadius: "lg",
    background: "background-ghost",
    color: "text-primary",
    font: "inherit",
    fontWeight: "medium",
    textAlign: "start",
    cursor: "pointer",
    _focusVisible: insetFocusRing,
  }),
  number: hstack({ gap: "2" }),
  tag: css({
    paddingInline: "2",
    borderRadius: "full",
    background: "background-tertiary",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
    fontWeight: "normal",
  }),
  restore: css({
    opacity: "[0]",
    _focusVisible: insetFocusRing,
    "li:is(:hover, :focus-within) > * > * > &": { opacity: "[1]" },
    "@media (hover: none)": { opacity: "[1]" },
  }),
  confirmation: css({
    minWidth: "0",
    margin: "0",
    borderStyle: "none",
    paddingBlockStart: "0",
    paddingInline: "3",
    paddingBlockEnd: "3",
    color: "text-secondary",
  }),
  detail: css({
    maxWidth: "full",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
    fontWeight: "normal",
    overflowWrap: "anywhere",
  }),
  more: hstack({ justify: "center", paddingBlock: "2" }),
};

type Restoration = { version: VersionEntry; base: VersionEntry };

const restoreFailure = (error: Error) => {
  if (error instanceof ORPCError && error.defined) {
    if (error.code === "CONFLICT") {
      return "Someone published a newer version. Close this and look at it before you restore.";
    }
    if (error.code === "BAD_REQUEST") return error.message;
  }
  return refusalReason(error) ?? "The version couldn’t be restored.";
};

export const VersionHistoryDialog = ({
  dioramaId,
  latest,
  shownId,
  mayRestore,
  onOpenVersion,
  onRestored,
  onClose,
}: {
  dioramaId: TypeId<"dio">;
  latest: VersionEntry;
  shownId: TypeId<"ver">;
  mayRestore: boolean;
  onOpenVersion: (version: VersionEntry) => void;
  onRestored: () => void;
  onClose: () => void;
}) => {
  const [confirming, setConfirming] = useState<Restoration>();
  const [cancelledId, setCancelledId] = useState<string>();
  const history = useInfiniteQuery(
    orpc.dioramas.history.infiniteOptions({
      input: (before: number | undefined) => ({ diorama_id: dioramaId, before }),
      initialPageParam: undefined,
      getNextPageParam: (page) => page.next_before,
    }),
  );
  const { refetch } = history;
  const versions = history.data?.pages.flatMap((page) => page.versions);
  const newestListed = versions?.[0];
  const current =
    newestListed !== undefined && newestListed.number > latest.number ? newestListed : latest;
  const missingId =
    newestListed !== undefined && newestListed.number < latest.number ? latest.id : undefined;
  useEffect(() => {
    if (missingId !== undefined) refetch().catch(console.error);
  }, [missingId, refetch]);
  const restoring = useMutation({
    mutationFn: async ({ version, base }: Restoration) =>
      orpc.dioramas.restoreVersion.call({
        diorama_id: dioramaId,
        version_id: version.id,
        base_version_id: base.id,
      }),
    onSuccess: ({ diorama }, { version }) => {
      notify(
        `Restored version ${version.number} as version ${diorama.current_version.number}. Page data stays as it is.`,
      );
      onRestored();
    },
  });
  const cancel = () => {
    setCancelledId(confirming?.version.id);
    setConfirming(undefined);
  };
  const explanationId = useId();
  const now = Temporal.Now.instant();

  return (
    <Dialog.Root
      open
      onOpenChange={(open, { reason }) => {
        if (open || restoring.isPending) return;
        if (confirming && reason === "escape-key") cancel();
        else onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.wideDialog}>
          <div className={styles.header}>
            <Dialog.Title className={styles.title}>Version history</Dialog.Title>
            <Dialog.Close className={button({ size: "icon", variant: "ghost" })} aria-label="Close">
              <X className={iconStyle} />
            </Dialog.Close>
          </div>
          {versions ? (
            <ul className={styles.list} aria-label="Versions">
              {versions.map((version) => {
                const isConfirming = confirming?.version.id === version.id;
                return (
                  <li
                    key={version.id}
                    className={styles.entry}
                    data-viewing={version.id === shownId ? "" : undefined}
                    data-confirming={isConfirming ? "" : undefined}
                  >
                    <div className={styles.rail}>
                      <span className={styles.dot} />
                    </div>
                    <div className={styles.card}>
                      <div className={styles.row}>
                        <button
                          type="button"
                          className={styles.version}
                          aria-current={version.id === shownId ? "true" : undefined}
                          disabled={restoring.isPending}
                          onClick={() => {
                            onOpenVersion(version);
                          }}
                        >
                          <span className={styles.number}>
                            Version {version.number}{" "}
                            {version.id === current.id && (
                              <span className={styles.tag}>Latest</span>
                            )}{" "}
                            {version.id === shownId && <span className={styles.tag}>Viewing</span>}
                          </span>{" "}
                          <span className={styles.detail}>
                            Published by {version.publisher}{" "}
                            <time dateTime={version.created_at}>
                              {timeAgo(version.created_at, now)}
                            </time>
                          </span>
                        </button>
                        {mayRestore && version.id !== current.id && !isConfirming && (
                          <Tooltip label="Restore">
                            <button
                              type="button"
                              className={cx(
                                button({ size: "icon", variant: "ghost" }),
                                styles.restore,
                              )}
                              aria-label={`Restore version ${version.number}`}
                              // oxlint-disable-next-line jsx-a11y/no-autofocus -- focus returns here from the confirmation
                              autoFocus={version.id === cancelledId}
                              disabled={restoring.isPending}
                              onClick={() => {
                                restoring.reset();
                                setConfirming({ version, base: current });
                              }}
                            >
                              <RotateCcw className={iconStyle} />
                            </button>
                          </Tooltip>
                        )}
                      </div>
                      {isConfirming && (
                        <fieldset
                          aria-label={`Restore version ${version.number}?`}
                          aria-describedby={explanationId}
                          className={styles.confirmation}
                        >
                          <span id={explanationId}>
                            This publishes version {version.number} and its data rules again as a
                            new version. Page data stays as it is.
                          </span>
                          <ErrorMessage
                            message={
                              restoring.isError ? restoreFailure(restoring.error) : undefined
                            }
                          />
                          <div className={styles.actions}>
                            <button
                              type="button"
                              className={button({ variant: "ghost" })}
                              // oxlint-disable-next-line jsx-a11y/no-autofocus -- replaces the focused Restore button
                              autoFocus
                              disabled={restoring.isPending}
                              onClick={cancel}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              className={button({ variant: "primary" })}
                              disabled={restoring.isPending}
                              onClick={() => {
                                restoring.mutate(confirming);
                              }}
                            >
                              {restoring.isPending
                                ? "Restoring…"
                                : `Restore version ${version.number}`}
                            </button>
                          </div>
                        </fieldset>
                      )}
                    </div>
                  </li>
                );
              })}
              {history.hasNextPage && (
                <li className={styles.more}>
                  <button
                    type="button"
                    className={button()}
                    disabled={history.isFetchingNextPage}
                    onClick={() => {
                      history.fetchNextPage().catch(console.error);
                    }}
                  >
                    {history.isFetchingNextPage ? "Loading…" : "Show older versions"}
                  </button>
                </li>
              )}
            </ul>
          ) : (
            history.isPending && <p className={styles.description}>Loading versions…</p>
          )}
          {history.isError && (
            <div>
              <ErrorMessage message="The versions couldn’t be loaded." />
              <div className={styles.actions}>
                <button
                  type="button"
                  className={button()}
                  onClick={() => {
                    (history.isFetchNextPageError
                      ? history.fetchNextPage()
                      : history.refetch()
                    ).catch(console.error);
                  }}
                >
                  Try again
                </button>
              </div>
            </div>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
