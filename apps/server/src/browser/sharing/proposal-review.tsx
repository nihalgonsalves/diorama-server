import type { GuestRole } from "@diorama-server/core/auth/roles";
import type { TypeId } from "@diorama-server/core/type-ids";
import { ORPCError } from "@orpc/client";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import type { SharingProposal } from "../../shared/sharing-proposals.ts";
import type { DioramaSharing } from "../../shared/sharing.ts";
import { orpc } from "../api-client.ts";
import { PendingButton } from "../pending-button.tsx";
import { notify } from "../toasts.tsx";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { guestRoleOptions, RoleMenu } from "./choice-menu.tsx";
import { touchTarget } from "./dialog-styles.ts";
import { Note } from "./note.tsx";

const styles = {
  list: css({ padding: "0", listStyle: "none" }),
  row: hstack({ gap: "3", paddingBlock: "2" }),
  roleChoice: hstack({ gap: "3", justify: "space-between" }),
  secondary: css({ color: "text-secondary" }),
  footer: hstack({ gap: "2", justify: "flex-end", flexWrap: "wrap" }),
  leaveOut: css({ flexShrink: "0", marginInlineEnd: "-3" }),
  settings: css({ marginInlineStart: "-3", marginInlineEnd: "auto" }),
};

export const reviewStyles = {
  who: css({ flex: "1", minWidth: "0", overflowWrap: "anywhere" }),
  held: css({ flexShrink: "0", color: "text-secondary" }),
};

export type ReviewProps = {
  dioramaId: TypeId<"dio">;
  proposalId: TypeId<"spr">;
  proposal: SharingProposal;
  sharing: DioramaSharing;
  onShared: (unsent: readonly string[]) => void;
  onDenied: () => void;
  onEnded: () => void;
  onOpenSettings: () => void;
};

type Addition = SharingProposal["additions"][number];

export const keyOf = ({ to }: Addition) => (to.kind === "everyone" ? to.kind : to.email);

const notSavedText = "Couldn’t save your answer. Try again.";

export const useReview = ({
  dioramaId,
  proposalId,
  proposal,
  onDenied,
  onEnded,
}: Pick<ReviewProps, "dioramaId" | "proposalId" | "proposal" | "onDenied" | "onEnded">) => {
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  const [role, setRole] = useState<GuestRole>(proposal.additions[0]?.role ?? "viewer");
  const [problem, setProblem] = useState<ReactNode>();
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);

  const fail = (text: ReactNode) => {
    if (closed.current) notify(notSavedText, { type: "error" });
    else setProblem(text);
  };
  const onError = (error: unknown) => {
    const hasEnded = error instanceof ORPCError && error.code === "PROPOSAL_ENDED";
    if (hasEnded && !closed.current) onEnded();
    else fail(notSavedText);
  };
  const denial = useMutation({
    ...orpc.sharing.denyProposal.mutationOptions(),
    networkMode: "always",
    onSuccess: onDenied,
    onError,
  });

  return {
    kept: proposal.additions.filter((addition) => !leftOut.has(keyOf(addition))),
    canLeaveOut: proposal.additions.length > 1,
    leaveOut: (key: string) => {
      setLeftOut((all) => new Set(all).add(key));
    },
    role,
    setRole,
    problem,
    clearProblem: () => {
      setProblem(undefined);
    },
    closed,
    fail,
    onError,
    isDenying: denial.isPending,
    deny: () => {
      setProblem(undefined);
      denial.mutate({ diorama_id: dioramaId, proposal_id: proposalId });
    },
  };
};

const GuardedApproveButton = ({
  pending,
  disabled,
  onClick,
  children,
}: {
  pending: boolean;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) => {
  const guard = useStolenClickGuard();
  return (
    <PendingButton
      variant="primary"
      className={touchTarget()}
      pending={pending}
      disabled={disabled || guard === "waiting"}
      onClick={onClick}
    >
      {children}
    </PendingButton>
  );
};

export const ReviewForm = ({
  review,
  rows,
  note,
  approveLabel,
  isApproving,
  canApprove,
  guardKey = "",
  onApprove,
  onOpenSettings,
}: {
  review: ReturnType<typeof useReview>;
  rows: readonly { key: string; content: ReactNode }[];
  note: ReactNode;
  approveLabel: string;
  isApproving: boolean;
  canApprove: boolean;
  guardKey?: string;
  onApprove: () => void;
  onOpenSettings: () => void;
}) => {
  const guard = useStolenClickGuard();
  const isDisabled = guard === "waiting" || isApproving || review.isDenying;
  return (
    <>
      <ul className={styles.list} aria-label="Proposed access">
        {rows.map(({ key, content }) => (
          <li key={key} className={styles.row}>
            {content}
            {review.canLeaveOut && (
              <button
                type="button"
                className={cx(button({ variant: "ghost" }), touchTarget(), styles.leaveOut)}
                aria-label={`Leave out ${key === "everyone" ? "everyone" : withVisibleCharacters(key)}`}
                aria-disabled={isDisabled}
                onClick={() => {
                  if (!isDisabled) review.leaveOut(key);
                }}
              >
                Leave out
              </button>
            )}
          </li>
        ))}
      </ul>
      {rows.length === 0 ? (
        <p className={styles.secondary}>You left everyone out.</p>
      ) : (
        <div className={styles.roleChoice}>
          Role
          <RoleMenu
            label="Role"
            value={review.role}
            options={guestRoleOptions}
            disabled={isDisabled}
            onChange={review.setRole}
          />
        </div>
      )}
      <p className={styles.secondary}>{note}</p>
      {review.problem !== undefined && (
        <Note problem role="alert">
          {review.problem}
        </Note>
      )}
      <div className={styles.footer}>
        <button
          type="button"
          className={cx(button({ variant: "ghost" }), touchTarget(), styles.settings)}
          onClick={onOpenSettings}
        >
          Open sharing settings
        </button>
        <PendingButton
          className={touchTarget()}
          pending={review.isDenying}
          disabled={isDisabled}
          onClick={review.deny}
        >
          Deny
        </PendingButton>
        <GuardedApproveButton
          key={`${guardKey}/${rows.length}`}
          pending={isApproving}
          disabled={isDisabled || !canApprove || rows.length === 0}
          onClick={() => {
            review.clearProblem();
            onApprove();
          }}
        >
          {approveLabel}
        </GuardedApproveButton>
      </div>
    </>
  );
};
