import { Dialog } from "@base-ui/react/dialog";
import type { TypeId } from "@diorama-server/core/type-ids";
import { ORPCError } from "@orpc/client";
import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { RotateCcw, X } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { dialogStyles } from "../../shared/dialog.ts";
import type { VersionEntry } from "../../shared/diorama-tools.ts";
import { ErrorMessage } from "../../shared/error-message.tsx";
import { iconStyle } from "../../shared/icon.ts";
import { Tooltip } from "../../shared/tooltip.tsx";
import { orpc } from "../api-client.ts";
import { refusalReason } from "../refusal-reason.ts";
import { notify } from "../toasts.tsx";

import { insetFocusRing, VersionItem, VersionList } from "./version-list.tsx";

const styles = {
  ...dialogStyles,
  header: hstack({ gap: "4", justify: "space-between", flexShrink: "0" }),
  title: css({ fontSize: "heading-sm", lineHeight: "heading-sm", fontWeight: "semibold" }),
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
            <VersionList>
              {versions.map((version) => {
                const isConfirming = confirming?.version.id === version.id;
                return (
                  <VersionItem
                    key={version.id}
                    version={version}
                    isLatest={version.id === current.id}
                    isShown={version.id === shownId}
                    isConfirming={isConfirming}
                    disabled={restoring.isPending}
                    now={now}
                    onOpen={() => {
                      onOpenVersion(version);
                    }}
                    action={
                      mayRestore &&
                      version.id !== current.id &&
                      !isConfirming && (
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
                      )
                    }
                  >
                    {isConfirming && (
                      <fieldset
                        aria-label={`Restore version ${version.number}?`}
                        aria-describedby={explanationId}
                        className={styles.confirmation}
                      >
                        <span id={explanationId}>
                          This publishes version {version.number} and its data rules again as a new
                          version. Page data stays as it is.
                        </span>
                        <ErrorMessage
                          message={restoring.isError ? restoreFailure(restoring.error) : undefined}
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
                  </VersionItem>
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
            </VersionList>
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
