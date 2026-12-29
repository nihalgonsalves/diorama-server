import type { SharedRole } from "@diorama-server/core/auth/roles";
import type { TypeId } from "@diorama-server/core/type-ids";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";

import type { AccessSubject, DioramaSharing, Person } from "../../shared/sharing.ts";
import { orpc } from "../api-client.ts";
import { notify } from "../toasts.tsx";
import { withVisibleCharacters } from "../visible-characters.ts";

import {
  type RoleChange,
  roleOf,
  type SaveResult,
  saveChanges,
  subjectOf,
  withChanges,
} from "./access-changes.ts";
import { Emails } from "./emails.tsx";

export const everyone: AccessSubject = { kind: "everyone" };

const slowSaveMs = 1_000;

type Attempt = {
  kind: "add" | "role" | "remove" | "general";
  changes: readonly RoleChange[];
};

export type Status = { text: ReactNode; failed?: boolean };

const notSaved = "Couldn’t save. Check who has access.";

const refusals = {
  FORBIDDEN: "You don’t own this page any more, so you can’t change who has access.",
  NOT_FOUND: "This page was deleted, or you can’t open it any more.",
};

const savedText = ({ kind, changes }: Attempt, sharing: DioramaSharing) => {
  const orgName = withVisibleCharacters(sharing.org_name);
  const everyoneHasAccess = roleOf(sharing, everyone) !== undefined;
  const texts: Record<Attempt["kind"], string> = {
    add: `${changes.length === 1 ? "1 person" : `${String(changes.length)} people`} added. Send them the link.`,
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

const notMembersText = (
  { changes }: Attempt,
  userIds: readonly string[],
  orgName: string,
): ReactNode => {
  const emails = changes.flatMap(({ subject }) => {
    if (subject.kind !== "person" || !userIds.includes(subject.user_id)) return [];
    const shown = subject.email ?? subject.name;
    return shown === undefined ? [] : [shown];
  });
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
  return { text: notMembersText(attempt, result.userIds, orgName), failed: true };
};

const useIsSlow = (isPending: boolean) => {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    if (!isPending) return undefined;
    const timer = setTimeout(() => {
      setIsSlow(true);
    }, slowSaveMs);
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
  const show = (shown: Status) => {
    if (closed.current) {
      if (shown.failed === true) notify(notSaved, { type: "error" });
    } else setStatus(shown);
  };
  const {
    mutate,
    isPending: isSaving,
    variables: attempted,
  } = useMutation({
    networkMode,
    scope: { id: `sharing-${dioramaId}` },
    mutationFn: async ({ changes }: Attempt) => {
      await queryClient.cancelQueries({ queryKey });
      const shown = queryClient.getQueryData(queryKey);
      if (!shown) throw new Error("There is no list to change");
      return { shown, result: await saveChanges(dioramaId, shown, changes) };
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
  const sharing = data && isSaving ? withChanges(data, attempted.changes) : data;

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
    changeRole,
    add,
  };
};
