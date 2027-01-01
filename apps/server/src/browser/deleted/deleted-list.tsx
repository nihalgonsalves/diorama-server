"use client";

import { deletedPath } from "@diorama-server/core/orgs/org-paths";
import { useMutation } from "@tanstack/react-query";
import { Box } from "lucide-react";
import { useState } from "react";
import type { z } from "zod";

import { css } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import type { DeletedSummary } from "../../shared/diorama-tools.ts";
import { emptyListStyle } from "../../shared/empty-list.tsx";
import { inlineIconStyle } from "../../shared/icon.ts";
import { ItemRow } from "../../shared/item-row.tsx";
import type { pagedInputSchema, DeletedList as Deleted } from "../../shared/library.ts";
import { pagedPath } from "../../shared/list-search.ts";
import { CardRows } from "../../shared/section.tsx";
import { timeAgo } from "../../shared/time-ago.ts";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { orpc } from "../api-client.ts";
import { ConfirmDialog } from "../confirm-dialog.tsx";
import { type Rendered, useLiveQuery } from "../live-query.ts";
import { PageLinks } from "../page-links.tsx";
import { notify } from "../toasts.tsx";
import { useRefreshUnlessLive } from "../use-refresh-unless-live.ts";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

const styles = {
  space: css({ color: "text-secondary", fontSize: "text-xs", overflowWrap: "anywhere" }),
  spaceLabel: css({ srOnly: true }),
};

const PurgeDialog = ({ diorama, onClose }: { diorama: DeletedSummary; onClose: () => void }) => {
  const refreshUnlessLive = useRefreshUnlessLive();
  const guard = useStolenClickGuard();
  const purge = useMutation({
    mutationFn: async () => orpc.dioramas.purge.call({ diorama_id: diorama.id }),
    onSuccess: () => {
      onClose();
      refreshUnlessLive();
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

export const DeletedList = ({
  orgSlug,
  page,
  input,
  rendered,
}: {
  orgSlug: string;
  page: number;
  input: z.input<typeof pagedInputSchema>;
  rendered: Rendered<Deleted>;
}) => {
  const { data: deleted = rendered.data, now } = useLiveQuery(
    orpc.library.watchDeleted.experimental_liveOptions({ input }),
    rendered,
  );
  const { has_next: hasNext } = deleted;
  const dioramas = deleted.dioramas.map(({ title, ...diorama }) =>
    Object.assign(diorama, { title: withVisibleCharacters(title) }),
  );
  const refreshUnlessLive = useRefreshUnlessLive();
  const guard = useStolenClickGuard(dioramas.map(({ id }) => id).join());
  const isHydrated = useIsHydrated();
  const [purging, setPurging] = useState<DeletedSummary>();
  const restoring = useMutation({
    mutationFn: async ({ id }: DeletedSummary) => orpc.dioramas.restore.call({ diorama_id: id }),
    onSuccess: (_, { title }) => {
      refreshUnlessLive();
      notify(`Restored “${title}”.`);
    },
    onError: (_, { title }) => {
      notify(`“${title}” couldn’t be restored.`, { type: "error" });
    },
  });
  return (
    <>
      {dioramas.length === 0 ? (
        <p className={emptyListStyle}>
          {page === 1 ? "Nothing deleted." : "Nothing else deleted."}
        </p>
      ) : (
        <CardRows>
          {dioramas.map((diorama) => (
            <ItemRow
              key={diorama.id}
              name={diorama.title}
              tags={
                diorama.space !== undefined && (
                  <span className={styles.space}>
                    <Box className={inlineIconStyle} aria-hidden="true" />
                    <span className={styles.spaceLabel}>Space: </span>
                    <bdi>{withVisibleCharacters(diorama.space)}</bdi>
                  </span>
                )
              }
              detail={
                <>
                  Deleted{" "}
                  <time dateTime={diorama.deleted_at}>{timeAgo(diorama.deleted_at, now)}</time>
                </>
              }
              action={
                <>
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
                  {diorama.space === undefined && (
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
                  )}
                </>
              }
            />
          ))}
        </CardRows>
      )}
      <PageLinks
        page={page}
        hasNext={hasNext}
        pathOf={(to) => pagedPath(deletedPath(orgSlug), to)}
      />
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
