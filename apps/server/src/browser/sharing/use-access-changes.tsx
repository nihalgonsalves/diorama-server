import type { GuestRole, SharedRole } from "@diorama-server/core/auth/roles";
import type { TypeId } from "@diorama-server/core/type-ids";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { countOf } from "../../shared/locale.ts";
import type { AccessSubject, DioramaSharing, Guest, Person } from "../../shared/sharing.ts";
import { orpc } from "../api-client.ts";
import { notify } from "../toasts.tsx";
import { withVisibleCharacters } from "../visible-characters.ts";

import {
  type GuestChange,
  type RoleChange,
  roleOf,
  type SaveResult,
  saveChanges,
  saveGuestChange,
  subjectOf,
  withChanges,
  withGuestChange,
} from "./access-changes.ts";
import { Emails } from "./emails.tsx";

export const everyone: AccessSubject = { kind: "everyone" };

const slowSaveAfter = Temporal.Duration.from({ seconds: 1 });

type MemberAttempt = {
  kind: "add" | "role" | "remove" | "general";
  changes: readonly RoleChange[];
};
type Attempt = MemberAttempt | ({ kind: "guest" } & GuestChange);

const withAttempt = (sharing: DioramaSharing, attempt: Attempt) =>
  attempt.kind === "guest"
    ? withGuestChange(sharing, attempt)
    : withChanges(sharing, attempt.changes);

const saveAttempt = async (
  dioramaId: TypeId<"dio">,
  shown: DioramaSharing,
  attempt: Attempt,
): Promise<SaveResult> =>
  attempt.kind === "guest"
    ? saveGuestChange(dioramaId, attempt)
    : saveChanges(dioramaId, shown, attempt.changes);

export type Status = { text: ReactNode; failed?: boolean };

const notSaved = "Couldn’t save. Check who has access.";

const refusals = {
  FORBIDDEN: "You don’t own this page any more, so you can’t change who has access.",
  NOT_FOUND: "This page was deleted, or you can’t open it any more.",
};

const savedText = (attempt: Attempt, sharing: DioramaSharing) => {
  if (attempt.kind === "guest") return attempt.to ? "Role changed." : "Access removed.";
  const { kind, changes } = attempt;
  const orgName = withVisibleCharacters(sharing.org_name);
  const everyoneHasAccess = roleOf(sharing, everyone) !== undefined;
  const texts: Record<MemberAttempt["kind"], string> = {
    add: `${countOf(changes.length, { one: "person", other: "people" })} added. Send them the link.`,
    role: "Role changed.",
    remove: everyoneHasAccess
      ? `Removed. Everyone at ${orgName} still has access.`
      : "Access removed.",
    general: everyoneHasAccess
      ? `Everyone at ${orgName} has access.`
      : "Only people you add have access.",
  };
  return texts[kind];
};

export const notMembersText = (people: readonly Person[], orgName: string): ReactNode => {
  const emails = people.flatMap(({ name, email }) => email ?? name ?? []);
  if (emails.length === 0) return `Someone left ${orgName}, so nothing changed.`;
  return (
    <>
      <Emails emails={emails} /> left {orgName}, so nothing changed.
    </>
  );
};

const statusAfter = (attempt: Attempt, result: SaveResult, shown: DioramaSharing): Status => {
  if (result.outcome === "saved") return { text: savedText(attempt, result.sharing) };
  if (result.outcome === "changed-elsewhere") {
    return { text: "Access changed in another window. Check it, then try again.", failed: true };
  }
  const orgName = withVisibleCharacters(shown.org_name);
  return { text: notMembersText(result.people, orgName), failed: true };
};

const useIsSlow = (isPending: boolean) => {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    if (!isPending) return undefined;
    const timer = setTimeout(() => {
      setIsSlow(true);
    }, slowSaveAfter.total("milliseconds"));
    return () => {
      clearTimeout(timer);
      setIsSlow(false);
    };
  }, [isPending]);
  return isSlow;
};

export const useAccessChanges = (dioramaId: TypeId<"dio">) => {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>();
  const [addedIds, setAddedIds] = useState<readonly string[]>([]);
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);

  const listQuery = orpc.sharing.get.queryOptions({ input: { diorama_id: dioramaId } });
  const { queryKey } = listQuery;
  // Offline, changes fail instead of waiting: one that is made later could surprise the owner.
  const networkMode = "always";
  const list = useQuery({ ...listQuery, networkMode, gcTime: 0, retry: false });
  const show = (shown: Status, whenClosed = notSaved) => {
    if (closed.current) {
      if (shown.failed === true) notify(whenClosed, { type: "error" });
    } else setStatus(shown);
  };
  const {
    mutate,
    isPending: isSaving,
    variables: attempted,
  } = useMutation({
    networkMode,
    scope: { id: `sharing-${dioramaId}` },
    mutationFn: async (attempt: Attempt) => {
      await queryClient.cancelQueries({ queryKey });
      const shown = queryClient.getQueryData(queryKey);
      if (!shown) throw new Error("There is no list to change");
      return { shown, result: await saveAttempt(dioramaId, shown, attempt) };
    },
    onSuccess: async ({ shown, result }, attempt) => {
      await queryClient.cancelQueries({ queryKey });
      if (result.outcome !== "not-members") queryClient.setQueryData(queryKey, result.sharing);
      show(statusAfter(attempt, result, shown));
    },
    onError: async () => {
      show({ text: notSaved, failed: true });
      await queryClient.invalidateQueries({ queryKey });
    },
  });
  const isSlow = useIsSlow(isSaving);

  const { data, error } = list;
  const sharing = data && isSaving ? withAttempt(data, attempted) : data;

  const change = (attempt: Attempt) => {
    setStatus(undefined);
    mutate(attempt);
  };
  const changeRole = (subject: AccessSubject, to: SharedRole | undefined) => {
    if (!sharing) return;
    const kind =
      roleOf(sharing, subject) !== undefined && to !== undefined
        ? "role"
        : subject.kind === "everyone"
          ? "general"
          : "remove";
    change({ kind, changes: [{ subject, to }] });
  };
  const add = (people: readonly Person[], role: SharedRole) => {
    setAddedIds((ids) => [...people.map(({ user_id }) => user_id), ...ids]);
    change({
      kind: "add",
      changes: people.map((person) => ({ subject: subjectOf(person), to: role })),
    });
  };

  const changeGuest = (userId: Guest["user_id"], to: GuestRole | undefined) => {
    change({ kind: "guest", userId, to });
  };

  const savingStatus: Status = { text: isSlow ? "Saving…" : "" };
  return {
    list,
    refusal:
      isDefinedError(error) && (error.code === "FORBIDDEN" || error.code === "NOT_FOUND")
        ? refusals[error.code]
        : undefined,
    sharing,
    addedIds,
    isSaving,
    status: isSaving ? savingStatus : status,
    setStatus,
    show,
    changeRole,
    changeGuest,
    add,
  };
};
