import { Dialog } from "@base-ui/react/dialog";
import { displayName, inQuotes } from "@diorama-server/core/auth/display-names";
import { orgPath, spacePath } from "@diorama-server/core/orgs/org-paths";
import type { TypeId } from "@diorama-server/core/type-ids";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Box, UserRound } from "lucide-react";
import { type ReactNode, useState } from "react";

import { css } from "#styled-system/css";
import { flex, hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { dialogStyles } from "../../shared/dialog.ts";
import { ErrorMessage } from "../../shared/error-message.tsx";
import { countOf } from "../../shared/locale.ts";
import type { MoveDestinations, MoveInput } from "../../shared/moving.ts";
import { RadioList, type RadioOption } from "../../shared/radio-list.tsx";
import type { ViewApi } from "../api-client.ts";
import { refusalReason } from "../refusal-reason.ts";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { AudienceChip } from "./audience-chip.tsx";
import { audienceOf, person } from "./audience.ts";

const styles = {
  ...dialogStyles,
  space: flex({ wrap: "wrap", align: "center", gap: "2" }),
  text: css({ margin: "0", color: "text-secondary" }),
  effects: css({
    margin: "0",
    paddingBlock: "3",
    paddingInlineStart: "6",
    paddingInlineEnd: "3",
    borderRadius: "md",
    background: "background-secondary",
    overflowWrap: "anywhere",
  }),
  buttons: hstack({ gap: "2", justify: "flex-end" }),
};

export type MovedTo = { owner: string; inSpace: boolean };

export type Destination = RadioOption<string> & {
  to: MoveInput["to"];
  name: string;
  movedTo: MovedTo;
  path: string;
  effects: string[];
};

const destinationsIn = (list: MoveDestinations, orgSlug: string): Destination[] => {
  const orgName = withVisibleCharacters(list.org_name);
  const current = list.spaces.find(({ id }) => id === list.current_space_id);
  const currentName = current && withVisibleCharacters(current.name);
  const spaces = list.spaces
    .filter((space) => space !== current)
    .map((space): Destination => {
      const name = withVisibleCharacters(space.name);
      const audience = audienceOf(space.audience, list, orgName);
      return {
        value: space.id,
        label: (
          <span className={styles.space}>
            <bdi>{name}</bdi>
            <AudienceChip
              audience={{ type: space.audience.type, name: audience.name }}
              orgName={orgName}
            />
          </span>
        ),
        Icon: Box,
        to: { type: "space", space_id: space.id },
        name,
        movedTo: { owner: inQuotes(displayName(space.name) ?? name), inSpace: true },
        path: spacePath(orgSlug, space.id),
        effects: [
          `${countOf(audience.people, person)} can open, edit, move and delete it.`,
          ...(currentName === undefined
            ? [
                "They can read page data that only you can see now, such as survey answers.",
                "Its sharing ends. People you shared it with lose access, unless they can use this space.",
              ]
            : [
                `They can read page data that only people in ${currentName} can see now, such as survey answers.`,
                `People in ${currentName} lose access, unless they can use this space.`,
              ]),
        ],
      };
    });
  if (currentName === undefined) return spaces;
  return [
    ...spaces,
    {
      value: "own-library",
      label: "Your library",
      Icon: UserRound,
      to: { type: "own-library" },
      name: "your library",
      movedTo: { owner: "you", inSpace: false },
      path: orgPath(orgSlug),
      effects: ["Only you can open it.", `Everyone else in ${currentName} loses access.`],
    },
  ];
};

const hasCode = (error: Error, code: "SPACE_NOT_USABLE" | "NEEDS_BROWSER") =>
  error instanceof ORPCError && error.defined && error.code === code;

const failureMessage = (error: Error) =>
  hasCode(error, "SPACE_NOT_USABLE")
    ? "You can’t use that space any more. Choose another one."
    : hasCode(error, "NEEDS_BROWSER")
      ? "It can’t be moved from chat any more. Move it in the browser."
      : (refusalReason(error) ?? "The diorama couldn’t be moved. Try again.");

const MoveForm = ({
  destinations,
  isMoving,
  error,
  onMove,
}: {
  destinations: Destination[];
  isMoving: boolean;
  error: string | undefined;
  onMove: (destination: Destination) => void;
}) => {
  const [chosen, setChosen] = useState<string>();
  const guard = useStolenClickGuard();
  const destination = destinations.find(({ value }) => value === chosen);
  return (
    <>
      <RadioList legend="Where to" options={destinations} value={chosen} onChange={setChosen} />
      {destination && (
        <ul className={styles.effects} aria-label="What changes">
          {destination.effects.map((effect) => (
            <li key={effect}>{effect}</li>
          ))}
        </ul>
      )}
      <ErrorMessage message={error} />
      <div className={styles.buttons}>
        <Dialog.Close className={button()} disabled={isMoving}>
          Cancel
        </Dialog.Close>
        <button
          type="button"
          className={button({ variant: "primary" })}
          disabled={!destination || isMoving || guard === "waiting"}
          onClick={() => {
            if (destination) onMove(destination);
          }}
        >
          {isMoving ? "Moving…" : "Move"}
        </button>
      </div>
    </>
  );
};

export const MoveDialog = ({
  moving,
  dioramaId,
  title,
  orgSlug,
  noSpaces,
  needsBrowser,
  onMoved,
  onClose,
}: {
  moving: ViewApi["moving"];
  dioramaId: TypeId<"dio">;
  title: string;
  orgSlug: string;
  noSpaces: ReactNode;
  needsBrowser?: ReactNode;
  onMoved: (destination: Destination) => void;
  onClose: () => void;
}) => {
  const networkMode = "always";
  const list = useQuery({
    ...moving.destinations.queryOptions({ input: { diorama_id: dioramaId } }),
    networkMode,
    gcTime: 0,
    // A move whose answer was lost can be repeated only while its destination is still listed.
    staleTime: "static",
    retry: false,
  });
  const move = useMutation({
    networkMode,
    mutationFn: async ({ to }: Destination) => moving.move.call({ diorama_id: dioramaId, to }),
    onSuccess: (_, destination) => {
      onMoved(destination);
      onClose();
    },
    onError: async (error) => {
      if (hasCode(error, "SPACE_NOT_USABLE")) await list.refetch();
    },
  });
  const destinations = list.data && destinationsIn(list.data, orgSlug);

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !move.isPending) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.wideDialog}>
          <Dialog.Title className={styles.title}>
            Move “{withVisibleCharacters(title)}”
          </Dialog.Title>
          {destinations && destinations.length > 0 ? (
            <MoveForm
              destinations={destinations}
              isMoving={move.isPending}
              error={move.isError ? failureMessage(move.error) : undefined}
              onMove={(destination) => {
                move.mutate(destination);
              }}
            />
          ) : (
            <>
              {destinations ? (
                <p className={styles.text}>{noSpaces}</p>
              ) : list.isError && hasCode(list.error, "NEEDS_BROWSER") ? (
                needsBrowser
              ) : list.isError ? (
                <ErrorMessage
                  message={refusalReason(list.error) ?? "Couldn’t load your spaces. Try again."}
                />
              ) : (
                <p className={styles.text}>Loading your spaces…</p>
              )}
              <div className={styles.buttons}>
                <Dialog.Close className={button()}>Close</Dialog.Close>
              </div>
            </>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
