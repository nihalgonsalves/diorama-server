import { Dialog } from "@base-ui/react/dialog";
import type { Org } from "@diorama-server/core/orgs/org-store";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { css } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { clientLabel, type ConnectedApp } from "../../shared/connected-apps.ts";
import { dialogStyles } from "../../shared/dialog.ts";
import { ErrorMessage } from "../../shared/error-message.tsx";
import { CardRows } from "../../shared/section.tsx";
import { UnverifiedChip } from "../../shared/unverified-chip.tsx";
import { orpc } from "../api-client.ts";
import { FeedbackChoice, SharingChoice } from "../app-permissions.tsx";
import { notify } from "../toasts.tsx";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";

const styles = {
  ...dialogStyles,
  about: hstack({ gap: "2", flexWrap: "wrap", marginBottom: "3", color: "text-secondary" }),
  note: css({ marginTop: "0", marginBottom: "3", color: "text-secondary" }),
  choices: css({ display: "contents" }),
  actions: hstack({ gap: "2", flexWrap: "wrap", marginTop: "4" }),
  answers: hstack({ gap: "2", marginInlineStart: "[auto]" }),
};

type Permissions = Pick<ConnectedApp, "shares_from_chat" | "sends_feedback">;

export const ManageAppDialog = ({
  app,
  activity,
  appName,
  org,
  offersFeedback,
  onDisconnect,
  onClose,
}: {
  app: ConnectedApp;
  activity: string;
  appName: string;
  org: Pick<Org, "kind" | "name">;
  offersFeedback: boolean;
  onDisconnect: () => void;
  onClose: () => void;
}) => {
  const queryClient = useQueryClient();
  const guard = useStolenClickGuard();
  const cancel = useRef<HTMLButtonElement>(null);
  const name = clientLabel(app.name);
  const [changes, setChanges] = useState<Partial<Permissions>>({});
  const chosen = { ...app, ...changes };
  const save = useMutation({
    mutationFn: async () => {
      if (Object.keys(changes).length === 0) return;
      await orpc.connectedApps.changePermissions.call({ client_id: app.client_id, ...changes });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: orpc.connectedApps.watch.key() });
      notify(`Saved ${name}.`);
      onClose();
    },
  });

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop forceRender className={styles.backdrop} />
        <Dialog.Popup className={styles.dialog} initialFocus={cancel}>
          <Dialog.Title className={styles.title}>Manage {name}</Dialog.Title>
          <div className={styles.about}>
            <UnverifiedChip client={app.name} />
            {activity}
          </div>
          {app.connections > 1 && (
            <p className={styles.note}>
              A box is ticked if any of the {app.connections} connections has the permission. If you
              click a box, saving sets it for all of them.
            </p>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (guard === "ready" && !save.isPending) save.mutate();
            }}
          >
            <fieldset className={styles.choices} disabled={save.isPending}>
              <CardRows>
                <SharingChoice
                  org={org}
                  checked={chosen.shares_from_chat}
                  onChange={({ currentTarget }) => {
                    setChanges({ ...changes, shares_from_chat: currentTarget.checked });
                  }}
                />
                {offersFeedback && (
                  <FeedbackChoice
                    appName={appName}
                    checked={chosen.sends_feedback}
                    onChange={({ currentTarget }) => {
                      setChanges({ ...changes, sends_feedback: currentTarget.checked });
                    }}
                  />
                )}
              </CardRows>
            </fieldset>
            <ErrorMessage
              message={save.isError ? "The permissions couldn’t be saved. Try again." : undefined}
            />
            <div className={styles.actions}>
              <button
                type="button"
                className={button({ variant: "danger" })}
                disabled={save.isPending}
                onClick={onDisconnect}
              >
                Disconnect
              </button>
              <div className={styles.answers}>
                <Dialog.Close ref={cancel} className={button()} disabled={save.isPending}>
                  Cancel
                </Dialog.Close>
                <button
                  type="submit"
                  className={button({ variant: "primary" })}
                  disabled={guard === "waiting" || save.isPending}
                >
                  Save
                </button>
              </div>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
