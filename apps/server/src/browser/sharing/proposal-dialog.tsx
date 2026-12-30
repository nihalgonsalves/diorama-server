import { Dialog } from "@base-ui/react/dialog";
import { inQuotes } from "@diorama-server/core/auth/display-names";
import { type GuestRole, hasRole } from "@diorama-server/core/auth/roles";
import type { TypeId } from "@diorama-server/core/type-ids";
import { isDefinedError, ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, CircleAlert } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { clientLabel } from "../../shared/connected-apps.ts";
import { dialogStyles } from "../../shared/dialog.ts";
import { iconStyle } from "../../shared/icon.ts";
import { pillStyle } from "../../shared/pill.ts";
import type { SharingProposal } from "../../shared/sharing-proposals.ts";
import type { AccessSubject, DioramaSharing, EmailMatch, Person } from "../../shared/sharing.ts";
import { orpc } from "../api-client.ts";
import { PendingButton } from "../pending-button.tsx";
import { notify } from "../toasts.tsx";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { type RoleChange, roleOf, saveChanges, subjectOf } from "./access-changes.ts";
import { PersonChoice } from "./add-people.tsx";
import { guestRoleOptions, RoleMenu } from "./choice-menu.tsx";
import { hintStyle, touchTarget } from "./dialog-styles.ts";
import { Emails } from "./emails.tsx";
import { Note } from "./note.tsx";
import { Avatar, PersonLabel } from "./person-label.tsx";
import { roleText } from "./role-text.ts";
import { everyone, notMembersText } from "./use-access-changes.tsx";

const styles = {
  ...dialogStyles,
  list: css({ padding: "0", listStyle: "none" }),
  row: hstack({ gap: "3", paddingBlock: "2" }),
  who: css({ flex: "1", minWidth: "0", overflowWrap: "anywhere" }),
  name: css({ fontWeight: "medium" }),
  unresolved: css({ flex: "1", minWidth: "0" }),
  held: css({ flexShrink: "0", color: "text-secondary" }),
  roleChoice: hstack({ gap: "3", justify: "space-between" }),
  secondary: css({ color: "text-secondary" }),
  footer: hstack({ gap: "2", justify: "flex-end", flexWrap: "wrap" }),
  problem: css({
    display: "block",
    color: "text-danger",
    fontSize: "text-xs",
    lineHeight: "text-xs",
  }),
  leaveOut: css({ flexShrink: "0", marginInlineEnd: "-3" }),
  settings: css({ marginInlineStart: "-3", marginInlineEnd: "auto" }),
};

type Addition = SharingProposal["additions"][number];

type Resolution =
  | { type: "found"; subject: AccessSubject; person?: Person; current: string | undefined }
  | { type: "unknown"; email: string }
  | { type: "unsure"; match: EmailMatch };

const currentLabel = (sharing: DioramaSharing, subject: AccessSubject, role: GuestRole) => {
  if (subject.kind === "person" && subject.user_id === sharing.owner.user_id) return "Owner";
  const held = roleOf(sharing, subject);
  return held !== undefined && hasRole(held, role) ? roleText[held].label : undefined;
};

const resolve = (
  { to }: Addition,
  role: GuestRole,
  sharing: DioramaSharing,
  matches: readonly EmailMatch[],
  picked: ReadonlyMap<string, Person>,
): Resolution => {
  if (to.kind === "everyone") {
    return { type: "found", subject: everyone, current: currentLabel(sharing, everyone, role) };
  }
  const match = matches.find(({ email }) => email === to.email);
  const [first, ...others] = match?.people ?? [];
  if (!match || !first) return { type: "unknown", email: to.email };
  const certain = others.length === 0 && first.email_verified ? first : undefined;
  const person = picked.get(to.email) ?? certain;
  if (!person) return { type: "unsure", match };
  const subject = subjectOf(person);
  return { type: "found", subject, person, current: currentLabel(sharing, subject, role) };
};

const keyOf = ({ to }: Addition) => (to.kind === "everyone" ? to.kind : to.email);

const notSavedText = "Couldn’t save your answer. Try again.";
const endedText = "This request expired or was replaced. Ask the app to share again.";

const GuardedShareButton = ({
  pending,
  disabled,
  onClick,
}: {
  pending: boolean;
  disabled: boolean;
  onClick: () => void;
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
      Share
    </PendingButton>
  );
};

const Review = ({
  dioramaId,
  proposalId,
  proposal,
  sharing,
  matches,
  onShared,
  onDenied,
  onEnded,
  onOpenSettings,
}: {
  dioramaId: TypeId<"dio">;
  proposalId: TypeId<"spr">;
  proposal: SharingProposal;
  sharing: DioramaSharing;
  matches: readonly EmailMatch[];
  onShared: () => void;
  onDenied: () => void;
  onEnded: () => void;
  onOpenSettings: () => void;
}) => {
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<ReadonlyMap<string, Person>>(new Map());
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  const [role, setRole] = useState<GuestRole>(proposal.additions[0]?.role ?? "viewer");
  const [problem, setProblem] = useState<ReactNode>();
  const guard = useStolenClickGuard();
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);
  const orgName = withVisibleCharacters(sharing.org_name);
  const canLeaveOut = proposal.additions.length > 1;

  const shown = proposal.additions
    .filter((addition) => !leftOut.has(keyOf(addition)))
    .map((addition) => ({
      addition,
      resolution: resolve(addition, role, sharing, matches, picked),
    }));
  const isResolved =
    shown.length > 0 && shown.every(({ resolution }) => resolution.type === "found");

  const fail = (text: ReactNode) => {
    if (closed.current) notify(notSavedText, { type: "error" });
    else setProblem(text);
  };
  const onError = (error: unknown) => {
    const hasEnded = error instanceof ORPCError && error.code === "PROPOSAL_ENDED";
    if (hasEnded && !closed.current) onEnded();
    else fail(notSavedText);
  };
  const approval = useMutation({
    networkMode: "always",
    mutationFn: async (changes: readonly RoleChange[]) =>
      saveChanges(dioramaId, sharing, changes, proposalId),
    onSuccess: (result) => {
      if (result.outcome === "not-members") {
        fail(notMembersText(result.people, orgName));
        return;
      }
      queryClient.setQueryData(
        orpc.sharing.get.queryKey({ input: { diorama_id: dioramaId } }),
        result.sharing,
      );
      if (result.outcome === "saved") onShared();
      else fail("Access changed in another window. Check this, then try again.");
    },
    onError,
  });
  const denial = useMutation({
    ...orpc.sharing.denyProposal.mutationOptions(),
    networkMode: "always",
    onSuccess: onDenied,
    onError,
  });
  const isDisabled = guard === "waiting" || approval.isPending || denial.isPending;

  const share = () => {
    setProblem(undefined);
    approval.mutate(
      shown.flatMap(({ resolution }) =>
        resolution.type === "found" && resolution.current === undefined
          ? [{ subject: resolution.subject, to: role }]
          : [],
      ),
    );
  };

  const recipient = (resolution: Resolution, email: string): ReactNode => {
    if (resolution.type === "unknown") {
      return (
        <>
          <Avatar>
            <CircleAlert className={iconStyle} />
          </Avatar>
          <div className={styles.who}>
            <Emails emails={[email]} />
            <span className={styles.problem}>
              Not a member of {orgName}.{" "}
              {canLeaveOut
                ? "Leave them out to share with the others."
                : "Deny this, or choose someone else in sharing settings."}
            </span>
          </div>
        </>
      );
    }
    if (resolution.type === "unsure") {
      return (
        <div className={styles.unresolved}>
          <PersonChoice
            match={resolution.match}
            sharing={sharing}
            disabled={isDisabled}
            canPickListed
            onPick={(person) => {
              setPicked((all) => new Map(all).set(email, person));
            }}
          />
        </div>
      );
    }
    return (
      <>
        {resolution.person ? (
          <PersonLabel person={resolution.person} />
        ) : (
          <>
            <Avatar>
              <Building2 className={iconStyle} />
            </Avatar>
            <div className={styles.who}>
              <div className={styles.name}>Everyone at {orgName}</div>
              <span className={hintStyle}>{roleText[role].everyoneHint}</span>
            </div>
          </>
        )}
        {resolution.current !== undefined && (
          <span className={styles.held}>Already {resolution.current.toLowerCase()}</span>
        )}
      </>
    );
  };

  return (
    <>
      <ul className={styles.list} aria-label="Proposed access">
        {shown.map(({ addition, resolution }) => {
          const key = keyOf(addition);
          return (
            <li key={key} className={styles.row}>
              {recipient(resolution, key)}
              {canLeaveOut && (
                <button
                  type="button"
                  className={cx(button({ variant: "ghost" }), touchTarget(), styles.leaveOut)}
                  aria-label={`Leave out ${key === "everyone" ? "everyone" : withVisibleCharacters(key)}`}
                  aria-disabled={isDisabled}
                  onClick={() => {
                    if (!isDisabled) setLeftOut((all) => new Set(all).add(key));
                  }}
                >
                  Leave out
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {shown.length === 0 && <p className={styles.secondary}>You left everyone out.</p>}
      {shown.length > 0 && (
        <div className={styles.roleChoice}>
          Role
          <RoleMenu
            label="Role"
            value={role}
            options={guestRoleOptions}
            disabled={isDisabled}
            onChange={setRole}
          />
        </div>
      )}
      <p className={styles.secondary}>They can also see earlier versions and all comments.</p>
      {problem !== undefined && (
        <Note problem role="alert">
          {problem}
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
          pending={denial.isPending}
          disabled={isDisabled}
          onClick={() => {
            setProblem(undefined);
            denial.mutate({ diorama_id: dioramaId, proposal_id: proposalId });
          }}
        >
          Deny
        </PendingButton>
        <GuardedShareButton
          key={`${picked.size}/${leftOut.size}`}
          pending={approval.isPending}
          disabled={isDisabled || !isResolved}
          onClick={share}
        />
      </div>
    </>
  );
};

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
  const emails = (proposal.data?.additions ?? []).flatMap(({ to }) =>
    to.kind === "email" ? [to.email] : [],
  );
  const decided = proposal.data?.status === "pending" ? undefined : proposal.data?.status;
  const isPending = proposal.data !== undefined && decided === undefined;
  const people = useQuery({
    ...orpc.sharing.findPeople.queryOptions({ input: { diorama_id: dioramaId, emails } }),
    ...once,
    enabled: isPending && emails.length > 0,
  });

  const client = proposal.data?.client ?? { type: "unnamed" as const };
  const appName = <bdi>{withVisibleCharacters(clientLabel(client))}</bdi>;
  const hasEnded = isDefinedError(proposal.error) && proposal.error.code === "PROPOSAL_ENDED";
  const status = answer ?? (hasEnded ? "ended" : decided);

  const body = () => {
    if (status !== undefined) {
      const texts = {
        approved: <>Shared. You can return to {appName}.</>,
        denied: <>Nothing was shared. You can return to {appName}.</>,
        replaced: endedText,
        ended: endedText,
      };
      return (
        <>
          <output className={styles.secondary}>{texts[status]}</output>
          <div className={styles.footer}>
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
    if (!proposal.data || !sharing.data || (emails.length > 0 && !people.data)) {
      return <p className={styles.secondary}>Loading…</p>;
    }
    return (
      <Review
        dioramaId={dioramaId}
        proposalId={proposalId}
        proposal={proposal.data}
        sharing={sharing.data}
        matches={people.data?.matches ?? []}
        onShared={() => {
          setAnswer("approved");
        }}
        onDenied={() => {
          setAnswer("denied");
        }}
        onEnded={() => {
          proposal.refetch().catch(console.error);
        }}
        onOpenSettings={onOpenSettings}
      />
    );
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
