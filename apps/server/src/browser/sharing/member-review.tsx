import { type GuestRole, hasRole } from "@diorama-server/core/auth/roles";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Building2, CircleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";

import { css } from "#styled-system/css";

import { iconStyle } from "../../shared/icon.ts";
import type { SharingProposal } from "../../shared/sharing-proposals.ts";
import type { AccessSubject, DioramaSharing, EmailMatch, Person } from "../../shared/sharing.ts";
import { orpc } from "../api-client.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { type RoleChange, saveChanges, subjectOf } from "./access-changes.ts";
import { everyone, roleOf } from "./access-subjects.ts";
import { PersonChoice } from "./add-people.tsx";
import { hintStyle } from "./dialog-styles.ts";
import { Emails } from "./emails.tsx";
import { Avatar, PersonLabel } from "./person-label.tsx";
import {
  keyOf,
  ReviewForm,
  type ReviewProps,
  reviewStyles,
  useReview,
} from "./proposal-review.tsx";
import { roleText } from "./role-text.ts";
import { notMembersText } from "./use-access-changes.tsx";

const styles = {
  name: css({ fontWeight: "medium" }),
  unresolved: css({ flex: "1", minWidth: "0" }),
  problem: css({
    display: "block",
    color: "text-danger",
    fontSize: "text-xs",
    lineHeight: "text-xs",
  }),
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

export const MemberReview = ({
  matches,
  onOpenSettings,
  ...props
}: ReviewProps & { matches: readonly EmailMatch[] }) => {
  const { dioramaId, proposalId, sharing, onShared } = props;
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<ReadonlyMap<string, Person>>(new Map());
  const review = useReview(props);
  const orgName = withVisibleCharacters(sharing.org_name);

  const shown = review.kept.map((addition) => ({
    key: keyOf(addition),
    resolution: resolve(addition, review.role, sharing, matches, picked),
  }));

  const approval = useMutation({
    networkMode: "always",
    mutationFn: async (changes: readonly RoleChange[]) =>
      saveChanges(dioramaId, sharing, changes, proposalId),
    onSuccess: (result) => {
      if (result.outcome === "not-members") {
        review.fail(notMembersText(result.people, orgName));
        return;
      }
      queryClient.setQueryData(
        orpc.sharing.get.queryKey({ input: { diorama_id: dioramaId } }),
        result.sharing,
      );
      if (result.outcome === "saved") onShared([]);
      else review.fail("Access changed in another window. Check this, then try again.");
    },
    onError: review.onError,
  });

  const recipient = (resolution: Resolution, email: string): ReactNode => {
    if (resolution.type === "unknown") {
      return (
        <>
          <Avatar>
            <CircleAlert className={iconStyle} />
          </Avatar>
          <div className={reviewStyles.who}>
            <Emails emails={[email]} />
            <span className={styles.problem}>
              Not a member of {orgName}.{" "}
              {review.canLeaveOut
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
            disabled={approval.isPending || review.isDenying}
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
            <div className={reviewStyles.who}>
              <div className={styles.name}>Everyone at {orgName}</div>
              <span className={hintStyle}>{roleText[review.role].everyoneHint}</span>
            </div>
          </>
        )}
        {resolution.current !== undefined && (
          <span className={reviewStyles.held}>Already {resolution.current.toLowerCase()}</span>
        )}
      </>
    );
  };

  return (
    <ReviewForm
      review={review}
      rows={shown.map(({ key, resolution }) => ({ key, content: recipient(resolution, key) }))}
      note="They can also see earlier versions and all comments."
      approveLabel="Share"
      isApproving={approval.isPending}
      canApprove={shown.every(({ resolution }) => resolution.type === "found")}
      guardKey={String(picked.size)}
      onApprove={() => {
        approval.mutate(
          shown.flatMap(({ resolution }) =>
            resolution.type === "found" && resolution.current === undefined
              ? [{ subject: resolution.subject, to: review.role }]
              : [],
          ),
        );
      }}
      onOpenSettings={onOpenSettings}
    />
  );
};
