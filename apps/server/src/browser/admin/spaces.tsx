"use client";

import type { TypeId } from "@diorama-server/core/type-ids";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Box, Plus } from "lucide-react";
import { useState } from "react";

import { css } from "#styled-system/css";
import { flex } from "#styled-system/patterns";

import { emptyListStyle } from "../../shared/empty-list.tsx";
import { iconStyle } from "../../shared/icon.ts";
import { ItemRow } from "../../shared/item-row.tsx";
import { countOf } from "../../shared/locale.ts";
import { CardRows } from "../../shared/section.tsx";
import type { Space, SpaceList } from "../../shared/spaces.ts";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { isNotFound, orpc } from "../api-client.ts";
import type { Rendered } from "../live-query.ts";
import { PendingButton } from "../pending-button.tsx";
import { notify } from "../toasts.tsx";
import { withVisibleCharacters } from "../visible-characters.ts";

import { AudienceChip } from "./audience-chip.tsx";
import { audienceOf, diorama, person } from "./audience.ts";
import { SpaceDialog } from "./space-dialog.tsx";

const styles = {
  header: flex({ wrap: "wrap", justify: "space-between", align: "center", gap: "3" }),
  explanation: css({ flex: "[1 1 16rem]", margin: "0", color: "text-secondary" }),
  list: css({ marginTop: "4" }),
  emptyTitle: css({ margin: "0", fontWeight: "medium" }),
  emptyText: css({ marginTop: "1", marginBottom: "0", color: "text-secondary" }),
};

export type ShownOrg = { id: TypeId<"org">; name: string };

export const Spaces = ({ org, rendered }: { org: ShownOrg; rendered: Rendered<SpaceList> }) => {
  const queryClient = useQueryClient();
  const queryKey = [...orpc.spaces.list.key({ input: { org_id: org.id } }), rendered.at];
  const {
    data: list,
    refetch,
    isFetching,
  } = useQuery({
    ...orpc.spaces.list.queryOptions({ input: { org_id: org.id } }),
    queryKey,
    initialData: rendered.data,
    // Load again only before a dialog opens or after a failed save. The text of an open dialog must
    // not change otherwise.
    staleTime: Infinity,
    retry: false,
    networkMode: "always",
  });
  const isHydrated = useIsHydrated();
  const [opened, setOpened] = useState<"new" | Space["id"]>();
  const isDisabled = !isHydrated || isFetching;

  const open = async (opens: "new" | Space["id"]) => {
    const { error } = await refetch();
    if (error) {
      notify(
        isNotFound(error)
          ? "You can’t manage spaces any more."
          : "The spaces couldn’t be loaded. Check your connection and try again.",
        { type: "error" },
      );
      return;
    }
    setOpened(opens);
  };

  const close = () => {
    setOpened(undefined);
  };
  const edited = list.spaces.find(({ id }) => id === opened);

  return (
    <>
      <div className={styles.header}>
        <p className={styles.explanation}>
          Everyone who can use a space can open, edit and delete all of its dioramas. You can’t put
          dioramas into spaces yet.
        </p>
        <PendingButton
          variant="primary"
          disabled={isDisabled}
          onClick={() => {
            void open("new");
          }}
        >
          <Plus className={iconStyle} aria-hidden="true" />
          New space
        </PendingButton>
      </div>
      <div className={styles.list}>
        {list.spaces.length === 0 ? (
          <div className={emptyListStyle}>
            <p className={styles.emptyTitle}>No spaces yet</p>
            <p className={styles.emptyText}>
              Create one for a team or a project. Its dioramas belong to the space, and stay when
              someone leaves.
            </p>
          </div>
        ) : (
          <CardRows>
            {list.spaces.map((space) => {
              const audience = audienceOf(space.audience, list, org.name);
              const name = withVisibleCharacters(space.name);
              return (
                <ItemRow
                  key={space.id}
                  icon={Box}
                  name={name}
                  tags={
                    <AudienceChip
                      audience={{ type: space.audience.type, name: audience.name }}
                      orgName={org.name}
                    />
                  }
                  detail={`${countOf(audience.people, person)} · ${countOf(space.dioramas, diorama)}`}
                  action={
                    <PendingButton
                      variant="ghost"
                      aria-label={`Edit ${name}`}
                      disabled={isDisabled}
                      onClick={() => {
                        void open(space.id);
                      }}
                    >
                      Edit
                    </PendingButton>
                  }
                />
              );
            })}
          </CardRows>
        )}
      </div>
      {(opened === "new" || edited) && (
        <SpaceDialog
          org={org}
          list={list}
          space={edited}
          onSaved={(saved, message) => {
            queryClient.setQueryData(queryKey, saved);
            close();
            notify(message);
          }}
          onFailed={async () => {
            await refetch();
          }}
          onClose={close}
        />
      )}
    </>
  );
};
