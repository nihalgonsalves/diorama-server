"use client";

import type { TypeId } from "@diorama-server/core/type-ids";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "waku/router/client";

import { button } from "#styled-system/recipes";

import { ErrorMessage } from "../../shared/error-message.tsx";
import { statusStyle } from "../../shared/status.ts";
import { orpc } from "../api-client.ts";
import { dayOf } from "../day.ts";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";
import { useTimeZone } from "../use-time-zone.ts";

export const DeletedNotice = ({
  id,
  title,
  purgeDueAt,
  now,
}: {
  id: TypeId<"dio">;
  title: string;
  purgeDueAt: string;
  now: string;
}) => {
  const router = useRouter();
  const guard = useStolenClickGuard();
  const timeZone = useTimeZone();
  const restoring = useMutation({
    mutationFn: async () => orpc.dioramas.restore.call({ diorama_id: id }),
    onSuccess: async () => router.reload(),
  });
  return (
    <div className={statusStyle}>
      <p>
        “{title}” is deleted: it opens for nobody until you restore it. On{" "}
        <time dateTime={purgeDueAt}>
          {dayOf(Temporal.Instant.from(purgeDueAt), Temporal.Instant.from(now), timeZone)}
        </time>
        , it’s deleted permanently.
      </p>
      <button
        type="button"
        className={button()}
        disabled={guard === "waiting" || restoring.isPending}
        onClick={() => {
          restoring.mutate();
        }}
      >
        {restoring.isPending ? "Restoring…" : "Restore"}
      </button>
      <ErrorMessage message={restoring.isError ? "It couldn’t be restored." : undefined} />
    </div>
  );
};
