"use client";

import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";

import { css } from "#styled-system/css";
import { flex } from "#styled-system/patterns";

import { iconStyle } from "../../shared/icon.ts";
import type { Space, SpaceList } from "../../shared/spaces.ts";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { isNotFound, orpc } from "../api-client.ts";
import type { Rendered } from "../live-query.ts";
import { PendingButton } from "../pending-button.tsx";
import { type ShownOrg, SpaceDialog } from "../spaces/space-dialog.tsx";
import { SpaceRows } from "../spaces/space-rows.tsx";
import { notify } from "../toasts.tsx";

const styles = {
  header: flex({ wrap: "wrap", justify: "space-between", align: "center", gap: "3" }),
  explanation: css({ flex: "[1 1 16rem]", margin: "0", color: "text-secondary" }),
  list: css({ marginTop: "4" }),
};

export const Spaces = ({ org, rendered }: { org: ShownOrg; rendered: Rendered<SpaceList> }) => {
  const {
    data: list,
    refetch,
    isFetching,
  } = useQuery({
    ...orpc.spaces.list.queryOptions({ input: { org_id: org.id } }),
    queryKey: [...orpc.spaces.list.key({ input: { org_id: org.id } }), rendered.at],
    initialData: rendered.data,
    // Don't load again on a timer or on focus. The text of an open dialog must not change.
    staleTime: Infinity,
    retry: false,
    networkMode: "always",
  });
  const isHydrated = useIsHydrated();
  const [opened, setOpened] = useState<"new" | Space["id"]>();
  const isDisabled = !isHydrated || isFetching;

  const reload = async (): Promise<"loaded" | "failed"> => {
    const { error } = await refetch();
    if (error) {
      notify(
        isNotFound(error)
          ? "You can’t manage spaces any more."
          : "The spaces couldn’t be loaded. Check your connection and try again.",
        { type: "error" },
      );
      return "failed";
    }
    return "loaded";
  };

  const open = async (opens: "new" | Space["id"]) => {
    if ((await reload()) === "loaded") setOpened(opens);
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
        <SpaceRows
          list={list}
          orgName={org.name}
          controlsFor={({ id, name }) => ({
            action: (
              <PendingButton
                variant="ghost"
                aria-label={`Edit ${name}`}
                disabled={isDisabled}
                onClick={() => {
                  void open(id);
                }}
              >
                Edit
              </PendingButton>
            ),
          })}
        />
      </div>
      {(opened === "new" || edited) && (
        <SpaceDialog
          org={org}
          list={list}
          space={edited}
          onSaved={(_, message) => {
            void reload();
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
