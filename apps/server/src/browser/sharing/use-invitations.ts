import type { TypeId } from "@diorama-server/core/type-ids";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { countOf } from "../../shared/locale.ts";
import { orpc } from "../api-client.ts";

import type { Status } from "./use-access-changes.tsx";

export const notAllSent =
  "Some invitations weren’t sent. Check the addresses and the list, or try again tomorrow.";
const notRemoved = "Couldn’t remove the invitation. Try again.";

export const useInvitations = (
  dioramaId: TypeId<"dio">,
  show: (status: Status, whenClosed: string) => void,
) => {
  const queryClient = useQueryClient();
  const refresh = async () =>
    queryClient.invalidateQueries({
      queryKey: orpc.sharing.get.queryKey({ input: { diorama_id: dioramaId } }),
    });
  // Offline, these fail instead of waiting: one that is made later could surprise the owner.
  const networkMode = "always";

  const send = useMutation(
    orpc.invitations.send.mutationOptions({
      networkMode,
      onSuccess: ({ unsent }, { emails }) => {
        const text = `${countOf(emails.length, { one: "invitation", other: "invitations" })} sent.`;
        show(unsent.length > 0 ? { text: notAllSent, failed: true } : { text }, notAllSent);
      },
      onError: () => {
        show({ text: notAllSent, failed: true }, notAllSent);
      },
      onSettled: refresh,
    }),
  );
  const remove = useMutation(
    orpc.invitations.remove.mutationOptions({
      networkMode,
      onSuccess: () => {
        show({ text: "Invitation removed." }, notRemoved);
      },
      onError: () => {
        show({ text: notRemoved, failed: true }, notRemoved);
      },
      onSettled: refresh,
    }),
  );

  return {
    isSending: send.isPending,
    isChanging: send.isPending || remove.isPending,
    send: send.mutate,
    remove: remove.mutate,
  };
};

export type Invitations = ReturnType<typeof useInvitations>;
