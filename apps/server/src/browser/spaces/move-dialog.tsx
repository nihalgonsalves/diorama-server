import { Dialog } from "@base-ui/react/dialog";
import type { TypeId } from "@diorama-server/core/type-ids";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";

import { css } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { dialogStyles } from "../../shared/dialog.ts";
import { ErrorMessage } from "../../shared/error-message.tsx";
import type { ViewApi } from "../api-client.ts";
import { hasErrorCode, refusalReason } from "../refusal-reason.ts";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { type Destination, destinationsIn, MoveDestinationPicker } from "./move-destinations.tsx";

const styles = {
  ...dialogStyles,
  text: css({ margin: "0", color: "text-secondary" }),
  buttons: hstack({ gap: "2", justify: "flex-end" }),
};

const failureMessage = (error: Error) =>
  hasErrorCode(error, "SPACE_NOT_USABLE")
    ? "You can’t use that space any more. Choose another one."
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
      <MoveDestinationPicker
        destinations={destinations}
        destination={destination}
        onChoose={setChosen}
      />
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
      if (hasErrorCode(error, "SPACE_NOT_USABLE")) await list.refetch();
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
              ) : list.isError && hasErrorCode(list.error, "NEEDS_BROWSER") ? (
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
