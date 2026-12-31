"use client";

import type { Org } from "@diorama-server/core/orgs/org-store";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plug } from "lucide-react";
import { useState } from "react";

import { button } from "#styled-system/recipes";

import { clientLabel, type ConnectedApp } from "../../shared/connected-apps.ts";
import { emptyListStyle } from "../../shared/empty-list.tsx";
import { ItemRow } from "../../shared/item-row.tsx";
import { pillStyle } from "../../shared/pill.ts";
import { CardRows, Section } from "../../shared/section.tsx";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { orpc } from "../api-client.ts";
import { ConfirmDialog } from "../confirm-dialog.tsx";
import { ConnectApp } from "../connect/connect-app.tsx";
import { dayOf } from "../day.ts";
import { type Rendered, useLiveQuery } from "../live-query.ts";
import { notify } from "../toasts.tsx";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";
import { useTimeZone } from "../use-time-zone.ts";

type Disconnecting = ConnectedApp | "all";

const disconnectedLabel = (which: Disconnecting) =>
  which === "all" ? "all apps" : clientLabel(which.name);

const activityOf = (app: ConnectedApp, now: Temporal.Instant, timeZone: string) => {
  const lastRefreshedAt = Temporal.Instant.from(app.last_refreshed_at);
  if (now.since(lastRefreshedAt).total("hours") <= 1) return "Active in the last hour";
  const connectedAt = Temporal.Instant.from(app.first_connected_at);
  return `Last active ${dayOf(lastRefreshedAt, now, timeZone)} · Connected ${dayOf(connectedAt, now, timeZone)}`;
};

export const ConnectedApps = ({
  appName,
  orgKind,
  rendered,
  mcpUrl,
}: {
  appName: string;
  orgKind: Org["kind"];
  rendered: Rendered<ConnectedApp[]>;
  mcpUrl: string;
}) => {
  const queryClient = useQueryClient();
  const { data: apps = rendered.data, now } = useLiveQuery(
    orpc.connectedApps.watch.experimental_liveOptions(),
    rendered,
  );
  const timeZone = useTimeZone();
  const guard = useStolenClickGuard();
  const isHydrated = useIsHydrated();
  const [disconnecting, setDisconnecting] = useState<Disconnecting>();
  const disconnect = useMutation({
    mutationFn: async (which: Disconnecting) =>
      which === "all"
        ? orpc.connectedApps.disconnectAll.call()
        : orpc.connectedApps.disconnect.call({ client_id: which.client_id }),
    onSuccess: (_, which) => {
      setDisconnecting(undefined);
      void queryClient.invalidateQueries({ queryKey: orpc.connectedApps.watch.key() });
      notify(`Disconnected ${disconnectedLabel(which)}.`);
    },
  });
  const ask = (which: Disconnecting) => {
    disconnect.reset();
    setDisconnecting(which);
  };

  return (
    <Section
      heading="Connected apps"
      description="Apps that can read and change dioramas as you."
      action={
        apps.length > 0 && (
          <button
            type="button"
            className={button({ variant: "ghost" })}
            disabled={!isHydrated}
            onClick={() => {
              ask("all");
            }}
          >
            Disconnect all
          </button>
        )
      }
      note={apps.length > 0 ? "Apps stay connected when you sign out of this browser." : undefined}
    >
      {apps.length === 0 ? (
        <div className={emptyListStyle}>No connected apps.</div>
      ) : (
        <CardRows>
          {apps.map((app) => (
            <ItemRow
              key={app.client_id}
              icon={Plug}
              name={clientLabel(app.name)}
              tags={
                <>
                  {app.name.type === "self-chosen" && (
                    <span className={pillStyle}>Unverified name</span>
                  )}
                  {app.connections > 1 && (
                    <span className={pillStyle}>{app.connections} connections</span>
                  )}
                  {app.shares_from_chat && (
                    <span className={pillStyle}>
                      {orgKind === "team" ? "Can share and move from chat" : "Can share from chat"}
                    </span>
                  )}
                </>
              }
              detail={activityOf(app, now, timeZone)}
              action={
                <button
                  type="button"
                  className={button({ variant: "ghost" })}
                  aria-label={`Disconnect ${clientLabel(app.name)}`}
                  disabled={!isHydrated}
                  onClick={() => {
                    ask(app);
                  }}
                >
                  Disconnect
                </button>
              }
            />
          ))}
        </CardRows>
      )}
      <ConnectApp appName={appName} mcpUrl={mcpUrl} />
      <ConfirmDialog
        open={disconnecting !== undefined}
        title={disconnecting !== undefined ? `Disconnect ${disconnectedLabel(disconnecting)}?` : ""}
        error={disconnect.isError ? "Disconnecting failed. Try again." : undefined}
        isPending={disconnect.isPending}
        confirmDisabled={guard === "waiting"}
        confirmLabel={disconnecting === "all" ? "Disconnect all" : "Disconnect"}
        pendingLabel="Disconnecting…"
        onConfirm={() => {
          if (disconnecting !== undefined) disconnect.mutate(disconnecting);
        }}
        onClose={() => {
          setDisconnecting(undefined);
        }}
      >
        {disconnecting === "all"
          ? "All apps stop working right away, and their drafts are deleted. Everything you’ve published stays. To use an app again, connect it from that app."
          : "The app stops working right away, and its drafts are deleted. Everything you’ve published stays. To use the app again, connect it from the app itself."}
      </ConfirmDialog>
    </Section>
  );
};
