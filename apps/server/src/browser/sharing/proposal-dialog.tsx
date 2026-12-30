import { Dialog } from "@base-ui/react/dialog";
import { inQuotes } from "@diorama-server/core/auth/display-names";
import { emailsIn } from "@diorama-server/core/sharing/proposal-store";
import type { TypeId } from "@diorama-server/core/type-ids";
import { isDefinedError } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { clientLabel } from "../../shared/connected-apps.ts";
import { dialogStyles } from "../../shared/dialog.ts";
import { pillStyle } from "../../shared/pill.ts";
import { orpc } from "../api-client.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { touchTarget } from "./dialog-styles.ts";
import { Emails } from "./emails.tsx";
import { InvitationReview } from "./invitation-review.tsx";
import { MemberReview } from "./member-review.tsx";
import { Note } from "./note.tsx";

const styles = {
  ...dialogStyles,
  secondary: css({ color: "text-secondary" }),
  footer: hstack({ gap: "2", justify: "flex-end", flexWrap: "wrap" }),
};

const endedText = "This request expired or was replaced. Ask the app to share again.";

const loading = <p className={styles.secondary}>Loading…</p>;

const once = {
  networkMode: "always",
  gcTime: 0,
  retry: false,
  refetchOnWindowFocus: false,
} as const;

export const ProposalDialog = ({
  dioramaId,
  proposalId,
  title,
  onClose,
  onOpenSettings,
}: {
  dioramaId: TypeId<"dio">;
  proposalId: TypeId<"spr">;
  title: string;
  onClose: () => void;
  onOpenSettings: () => void;
}) => {
  const popup = useRef<HTMLDivElement>(null);
  const [answer, setAnswer] = useState<"approved" | "denied">();
  const [unsent, setUnsent] = useState<readonly string[]>();
  const proposal = useQuery({
    ...orpc.sharing.getProposal.queryOptions({
      input: { diorama_id: dioramaId, proposal_id: proposalId },
    }),
    ...once,
  });
  const sharing = useQuery({
    ...orpc.sharing.get.queryOptions({ input: { diorama_id: dioramaId } }),
    ...once,
  });
  const emails = emailsIn(proposal.data?.additions ?? []);
  const decided = proposal.data?.status === "pending" ? undefined : proposal.data?.status;
  const isPending = proposal.data !== undefined && decided === undefined;
  const people = useQuery({
    ...orpc.sharing.findPeople.queryOptions({ input: { diorama_id: dioramaId, emails } }),
    ...once,
    enabled: isPending && emails.length > 0 && sharing.data?.org_kind === "team",
  });

  const client = proposal.data?.client ?? { type: "unnamed" as const };
  const appName = <bdi>{withVisibleCharacters(clientLabel(client))}</bdi>;
  const hasEnded = isDefinedError(proposal.error) && proposal.error.code === "PROPOSAL_ENDED";
  const status = answer ?? (hasEnded ? "ended" : decided);
  const mayBeUnsent =
    status === "approved" &&
    (unsent === undefined ? sharing.data?.org_kind === "personal" : unsent.length > 0);

  const approvedText = () => {
    if (!mayBeUnsent) return "Shared.";
    if (!unsent) return "Approved. Check in sharing settings that every invitation was sent.";
    return (
      <>
        Couldn’t send an invitation to <Emails emails={unsent} />. Check this in sharing settings,
        or try again tomorrow.
      </>
    );
  };

  const body = () => {
    if (status !== undefined) {
      const texts = {
        approved: (
          <>
            {approvedText()} You can return to {appName}.
          </>
        ),
        denied: <>Nothing was shared. You can return to {appName}.</>,
        replaced: endedText,
        ended: endedText,
      };
      return (
        <>
          <output className={styles.secondary}>{texts[status]}</output>
          <div className={styles.footer}>
            {mayBeUnsent && (
              <button
                type="button"
                className={cx(button(), touchTarget())}
                onClick={onOpenSettings}
              >
                Open sharing settings
              </button>
            )}
            <Dialog.Close className={cx(button(), touchTarget())}>Close</Dialog.Close>
          </div>
        </>
      );
    }
    const failed = [proposal, sharing, people].filter(({ isError }) => isError);
    if (failed.length > 0) {
      const { error } = people;
      const isLimited = isDefinedError(error) && error.code === "TOO_MANY_REQUESTS";
      return (
        <>
          <Note problem role="alert">
            {isLimited
              ? "You looked up too many emails. Wait a minute, then try again."
              : "Couldn’t load this request."}
          </Note>
          <div className={styles.footer}>
            <button
              type="button"
              className={cx(button(), touchTarget())}
              onClick={() => {
                for (const { refetch } of failed) refetch().catch(console.error);
              }}
            >
              Try again
            </button>
          </div>
        </>
      );
    }
    if (!proposal.data || !sharing.data) return loading;
    const review = {
      dioramaId,
      proposalId,
      proposal: proposal.data,
      sharing: sharing.data,
      onShared: (notSent: readonly string[]) => {
        setUnsent(notSent);
        setAnswer("approved");
      },
      onDenied: () => {
        setAnswer("denied");
      },
      onEnded: () => {
        proposal.refetch().catch(console.error);
      },
      onOpenSettings,
    };
    if (sharing.data.org_kind === "personal") return <InvitationReview {...review} />;
    if (emails.length > 0 && !people.data) return loading;
    return <MemberReview {...review} matches={people.data?.matches ?? []} />;
  };

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup ref={popup} className={styles.wideDialog} initialFocus={popup}>
          <Dialog.Title className={styles.title}>
            {appName} wants to share <bdi>{inQuotes(withVisibleCharacters(title))}</bdi>
          </Dialog.Title>
          {client.type === "self-chosen" && (
            <div>
              <span className={pillStyle}>Unverified name</span>
            </div>
          )}
          {body()}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
