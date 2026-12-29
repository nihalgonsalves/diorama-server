"use client";

import type { TypeId } from "@diorama-server/core/type-ids";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "waku/router/client";

import { button } from "#styled-system/recipes";

import { ErrorMessage } from "../../shared/error-message.tsx";
import { statusStyle } from "../../shared/status.ts";
import { orpc } from "../api-client.ts";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";

export const DeletedNotice = ({ id, title }: { id: TypeId<"dio">; title: string }) => {
  const router = useRouter();
  const guard = useStolenClickGuard();
  const restoring = useMutation({
    mutationFn: async () => orpc.dioramas.restore.call({ diorama_id: id }),
    onSuccess: async () => router.reload(),
  });
  return (
    <div className={statusStyle}>
      <p>“{title}” is deleted: it opens for nobody until you restore it.</p>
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
