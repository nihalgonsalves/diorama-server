"use client";

import type { Org } from "@diorama-server/core/orgs/org-store";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Plug, X } from "lucide-react";
import { useState } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { clientLabel, type ConnectedApp } from "../../shared/connected-apps.ts";
import { emptyListStyle } from "../../shared/empty-list.tsx";
import { iconStyle } from "../../shared/icon.ts";
import { ItemRow } from "../../shared/item-row.tsx";
import { pillStyle } from "../../shared/pill.ts";
import { CardRows, Section } from "../../shared/section.tsx";
import { UnverifiedChip } from "../../shared/unverified-chip.tsx";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { orpc } from "../api-client.ts";
import { ConfirmDialog } from "../confirm-dialog.tsx";
import { ConnectApp } from "../connect/connect-app.tsx";
import { dayOf } from "../day.ts";
import { type Rendered, useLiveQuery } from "../live-query.ts";
import { notify } from "../toasts.tsx";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";
import { useTimeZone } from "../use-time-zone.ts";

import { ManageAppDialog } from "./manage-app-dialog.tsx";

const styles = {
  permissions: css({
    margin: "0",
    marginTop: "1",
    padding: "0",
    listStyle: "none",
  }),
  permission: hstack({ gap: "1" }),
  allowed: cx(iconStyle, css({ flexShrink: "0", color: "text-success" })),
  refused: cx(iconStyle, css({ flexShrink: "0" })),
};

const Permission = ({ allowed, what }: { allowed: boolean; what: string }) => (
  <li className={styles.permission}>
    {allowed ? (
      <Check className={styles.allowed} aria-hidden="true" />
    ) : (
      <X className={styles.refused} aria-hidden="true" />
    )}
    {allowed ? "Can" : "Can’t"} {what}
  </li>
);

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
  org,
  offersFeedback,
  rendered,
  mcpUrl,
  inspectorUrl,
}: {
  appName: string;
  org: Pick<Org, "kind" | "name">;
  offersFeedback: boolean;
  rendered: Rendered<ConnectedApp[]>;
  mcpUrl: string;
  inspectorUrl: string | undefined;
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
  const [managedId, setManagedId] = useState<string>();
  const managed = apps.find(({ client_id }) => client_id === managedId);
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
                  <UnverifiedChip client={app.name} />
                  {app.connections > 1 && (
                    <span className={pillStyle}>{app.connections} connections</span>
                  )}
                </>
              }
              detail={
                <>
                  {activityOf(app, now, timeZone)}
                  <ul className={styles.permissions}>
                    <Permission allowed={app.shares_from_chat} what="manage sharing" />
                    {offersFeedback && (
                      <Permission allowed={app.sends_feedback} what="send feedback" />
                    )}
                  </ul>
                </>
              }
              action={
                <button
                  type="button"
                  className={button({ variant: "ghost" })}
                  aria-label={`Manage ${clientLabel(app.name)}`}
                  disabled={!isHydrated}
                  onClick={() => {
                    setManagedId(app.client_id);
                  }}
                >
                  Manage
                </button>
              }
            />
          ))}
        </CardRows>
      )}
      <ConnectApp appName={appName} mcpUrl={mcpUrl} inspectorUrl={inspectorUrl} />
      {managed && (
        <ManageAppDialog
          key={managed.client_id}
          app={managed}
          activity={activityOf(managed, now, timeZone)}
          appName={appName}
          org={org}
          offersFeedback={offersFeedback}
          onDisconnect={() => {
            setManagedId(undefined);
            ask(managed);
          }}
          onClose={() => {
            setManagedId(undefined);
          }}
        />
      )}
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
