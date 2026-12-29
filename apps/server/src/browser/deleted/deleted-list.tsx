"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { css } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import type { DeletedSummary } from "../../shared/diorama-tools.ts";
import { emptyListStyle } from "../../shared/empty-list.tsx";
import { timeAgo } from "../../shared/time-ago.ts";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { orpc } from "../api-client.ts";
import { ConfirmDialog } from "../confirm-dialog.tsx";
import { notify } from "../toasts.tsx";
import { useRefresh } from "../use-refresh.ts";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";

const styles = {
  list: css({
    padding: "0",
    margin: "0",
    listStyle: "none",
    overflow: "hidden",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-secondary",
    borderRadius: "lg",
  }),
  row: hstack({
    gap: "3",
    paddingBlock: "2",
    paddingInline: "3",
    "&:not(:last-child)": {
      borderBottomWidth: "regular",
      borderBottomStyle: "solid",
      borderBottomColor: "border-secondary",
    },
  }),
  details: css({ display: "flex", flexDirection: "column", flex: "1", minWidth: "0" }),
  name: css({ truncate: true, fontWeight: "medium" }),
  when: css({ color: "text-secondary", fontSize: "text-xs", lineHeight: "text-xs" }),
};

const PurgeDialog = ({ diorama, onClose }: { diorama: DeletedSummary; onClose: () => void }) => {
  const refresh = useRefresh();
  const guard = useStolenClickGuard();
  const purge = useMutation({
    mutationFn: async () => orpc.dioramas.purge.call({ diorama_id: diorama.id }),
    onSuccess: () => {
      onClose();
      void refresh();
      notify(`Deleted “${diorama.title}” permanently.`);
    },
  });
  return (
    <ConfirmDialog
      open
      title={`Delete “${diorama.title}” permanently?`}
      error={purge.isError ? "It couldn’t be deleted permanently." : undefined}
      isPending={purge.isPending}
      confirmDisabled={guard === "waiting"}
      confirmLabel="Delete permanently"
      pendingLabel="Deleting…"
      onConfirm={() => {
        purge.mutate();
      }}
      onClose={onClose}
    >
      Deletes every version and all stored data. This cannot be undone.
    </ConfirmDialog>
  );
};

export const DeletedList = ({ dioramas, now }: { dioramas: DeletedSummary[]; now: string }) => {
  const refresh = useRefresh();
  const guard = useStolenClickGuard();
  const isHydrated = useIsHydrated();
  const [purging, setPurging] = useState<DeletedSummary>();
  const restoring = useMutation({
    mutationFn: async ({ id }: DeletedSummary) => orpc.dioramas.restore.call({ diorama_id: id }),
    onSuccess: (_, { title }) => {
      void refresh();
      notify(`Restored “${title}”.`);
    },
    onError: (_, { title }) => {
      notify(`“${title}” couldn’t be restored.`, { type: "error" });
    },
  });
  if (dioramas.length === 0) return <p className={emptyListStyle}>Nothing deleted.</p>;
  const shownAt = Temporal.Instant.from(now);
  return (
    <>
      <ul className={styles.list}>
        {dioramas.map((diorama) => (
          <li key={diorama.id} className={styles.row}>
            <span className={styles.details}>
              <span className={styles.name}>{diorama.title}</span>
              <span className={styles.when}>
                Deleted{" "}
                <time dateTime={diorama.deleted_at}>{timeAgo(diorama.deleted_at, shownAt)}</time>
              </span>
            </span>
            <button
              type="button"
              className={button()}
              aria-label={`Restore “${diorama.title}”`}
              disabled={guard === "waiting" || restoring.isPending}
              onClick={() => {
                restoring.mutate(diorama);
              }}
            >
              Restore
            </button>
            <button
              type="button"
              className={button({ variant: "danger" })}
              aria-label={`Delete “${diorama.title}” permanently`}
              disabled={!isHydrated}
              onClick={() => {
                setPurging(diorama);
              }}
            >
              Delete permanently…
            </button>
          </li>
        ))}
      </ul>
      {purging && (
        <PurgeDialog
          diorama={purging}
          onClose={() => {
            setPurging(undefined);
          }}
        />
      )}
    </>
  );
};
