import { needsInvitation } from "@diorama-server/core/sharing/needs-invitation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Mail } from "lucide-react";

import { iconStyle } from "../../shared/icon.ts";
import { pillStyle } from "../../shared/pill.ts";
import { orpc } from "../api-client.ts";
import { notify } from "../toasts.tsx";

import { Emails } from "./emails.tsx";
import { Avatar } from "./person-label.tsx";
import {
  keyOf,
  ReviewForm,
  type ReviewProps,
  reviewStyles,
  useReview,
} from "./proposal-review.tsx";
import { notAllSent } from "./use-invitations.ts";

const labels = { "own-address": "You", "already-invited": "Already invited", needed: undefined };

export const InvitationReview = ({ onOpenSettings, ...props }: ReviewProps) => {
  const { dioramaId, proposalId, proposal, sharing, onShared } = props;
  const queryClient = useQueryClient();
  const review = useReview(props);
  const emails = review.kept.map(keyOf);
  const known = {
    ownerEmail: sharing.owner.email,
    invitations: sharing.invitations.map(({ email, role, was_sent: wasSent }) => ({
      email,
      role,
      wasSent,
    })),
  };

  const approval = useMutation(
    orpc.invitations.approveProposal.mutationOptions({
      networkMode: "always",
      onSuccess: async ({ unsent }) => {
        if (review.closed.current && unsent.length > 0) notify(notAllSent, { type: "error" });
        onShared(unsent);
        await queryClient.invalidateQueries({
          queryKey: orpc.sharing.get.queryKey({ input: { diorama_id: dioramaId } }),
        });
      },
      onError: review.onError,
    }),
  );

  return (
    <ReviewForm
      review={review}
      rows={emails.map((email) => {
        const held = labels[needsInvitation(email, review.role, known)];
        return {
          key: email,
          content: (
            <>
              <Avatar>
                <Mail className={iconStyle} />
              </Avatar>
              <div className={reviewStyles.who}>
                <Emails emails={[email]} />
                {proposal.new_emails?.includes(email) === true && held === undefined && (
                  <div>
                    <span className={pillStyle}>New address</span>
                  </div>
                )}
              </div>
              {held !== undefined && <span className={reviewStyles.held}>{held}</span>}
            </>
          ),
        };
      })}
      note="The email shows your address. Anyone with its link can accept it once, with any account. They can also see earlier versions and all comments."
      approveLabel="Invite"
      isApproving={approval.isPending}
      canApprove
      onApprove={() => {
        approval.mutate({
          diorama_id: dioramaId,
          proposal_id: proposalId,
          emails,
          role: review.role,
        });
      }}
      onOpenSettings={onOpenSettings}
    />
  );
};
