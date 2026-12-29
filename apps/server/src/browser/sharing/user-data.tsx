import type { TypeId } from "@diorama-server/core/type-ids";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useState } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { iconStyle } from "../../shared/icon.ts";
import { countOf, locale } from "../../shared/locale.ts";
import type { PrivateArea } from "../../shared/private-areas.ts";
import { orpc } from "../api-client.ts";
import { ConfirmDialog } from "../confirm-dialog.tsx";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { hintStyle, touchTarget } from "./dialog-styles.ts";
import { Note } from "./note.tsx";
import { PersonLabel, spokenName } from "./person-label.tsx";

const styles = {
  section: css({
    flexShrink: "0",
    paddingTop: "4",
    borderTopWidth: "regular",
    borderTopStyle: "solid",
    borderTopColor: "border-secondary",
  }),
  summary: hstack({
    gap: "2",
    width: "[fit-content]",
    cursor: "pointer",
    fontWeight: "medium",
    listStyle: "none",
    "&::-webkit-details-marker": { display: "none" },
  }),
  chevron: cx(
    iconStyle,
    css({ color: "text-secondary", "details[open] > summary > &": { rotate: "[90deg]" } }),
  ),
  hint: cx(hintStyle, css({ marginTop: "2" })),
  list: css({
    maxHeight: "[12rem]",
    marginInline: "-6",
    marginBottom: "0",
    paddingInline: "6",
    listStyle: "none",
    overflowY: "auto",
    _narrow: { marginInline: "-4", paddingInline: "4" },
  }),
  person: hstack({ gap: "3", paddingBlock: "2" }),
};

const sizeFormat = new Intl.NumberFormat(locale, {
  style: "unit",
  unit: "megabyte",
  maximumFractionDigits: 1,
});

const sizeText = (bytes: number) =>
  bytes < 100_000 ? "less than 0.1 MB" : sizeFormat.format(bytes / 1_000_000);

const usageText = ({ documents, bytes }: PrivateArea) =>
  `${countOf(documents, { one: "document", other: "documents" })}, ${sizeText(bytes)}`;

const deletionTitle = ({ name, email }: PrivateArea) => {
  const shown = name ?? email;
  const whose = shown === undefined ? "their" : `${withVisibleCharacters(shown)}’s`;
  return `Permanently delete ${whose} page data?`;
};

export const UserData = ({
  dioramaId,
  disabled,
  onCleared,
}: {
  dioramaId: TypeId<"dio">;
  disabled: boolean;
  onCleared: () => void;
}) => {
  const queryClient = useQueryClient();
  const guard = useStolenClickGuard();
  const [clearing, setClearing] = useState<PrivateArea>();
  // Offline, deleting fails instead of waiting: a later one could surprise the owner.
  const networkMode = "always";
  const listQuery = orpc.privateAreas.list.queryOptions({ input: { diorama_id: dioramaId } });
  const { data, isError } = useQuery({ ...listQuery, networkMode, gcTime: 0, retry: false });
  const clear = useMutation({
    networkMode,
    mutationFn: async ({ user_id }: PrivateArea) =>
      orpc.privateAreas.clear.call({ diorama_id: dioramaId, user_id }),
    onSuccess: (_, { user_id }) => {
      queryClient.setQueryData(
        listQuery.queryKey,
        (shown) => shown && { areas: shown.areas.filter((area) => area.user_id !== user_id) },
      );
      setClearing(undefined);
      onCleared();
    },
  });

  if (!data) return isError && <Note problem>Couldn’t load the user data.</Note>;
  if (data.areas.length === 0 && !clearing) return null;
  return (
    <details className={styles.section}>
      <summary className={styles.summary}>
        <ChevronRight className={styles.chevron} aria-hidden="true" />
        User data
      </summary>
      <p className={styles.hint}>
        Data that this page keeps separately for each person. It uses the page’s space.
      </p>
      <ul className={styles.list} aria-label="People with user data">
        {data.areas.map((area) => (
          <li key={area.user_id} className={styles.person}>
            <PersonLabel person={area} detail={usageText(area)} />
            <button
              type="button"
              className={cx(button(), touchTarget())}
              aria-label={`Delete user data of ${spokenName(area)}`}
              disabled={disabled}
              onClick={() => {
                clear.reset();
                setClearing(area);
              }}
            >
              Delete…
            </button>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={clearing !== undefined}
        title={clearing ? deletionTitle(clearing) : ""}
        error={clear.isError ? "Deleting failed. Try again." : undefined}
        isPending={clear.isPending}
        confirmDisabled={guard === "waiting"}
        confirmLabel="Delete"
        pendingLabel="Deleting…"
        onConfirm={() => {
          if (clearing) clear.mutate(clearing);
        }}
        onClose={() => {
          setClearing(undefined);
        }}
      />
    </details>
  );
};
