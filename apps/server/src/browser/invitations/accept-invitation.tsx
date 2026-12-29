"use client";

import { useMutation } from "@tanstack/react-query";

import { grid } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { ErrorMessage } from "../../shared/error-message.tsx";
import { orpc } from "../api-client.ts";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";

const actionsStyle = grid({ columns: 2, gap: "2", "& > *": { justifyContent: "center" } });

export const AcceptInvitation = ({ token }: { token: string }) => {
  const guard = useStolenClickGuard();
  const accept = useMutation({
    mutationFn: async () => orpc.invitations.accept.call({ token }),
    onSuccess: (accepted) => {
      if (accepted.outcome === "accepted") window.location.assign(accepted.path);
      else window.location.reload();
    },
  });
  return (
    <>
      <ErrorMessage message={accept.isError ? "Accepting failed. Try again." : undefined} />
      <div className={actionsStyle}>
        <a className={button()} href="/">
          Not now
        </a>
        <button
          type="button"
          className={button({ variant: "primary" })}
          disabled={guard === "waiting" || accept.isPending || accept.isSuccess}
          onClick={() => {
            accept.mutate();
          }}
        >
          Accept
        </button>
      </div>
    </>
  );
};
