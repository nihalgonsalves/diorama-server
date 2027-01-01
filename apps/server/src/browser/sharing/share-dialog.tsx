import { Dialog } from "@base-ui/react/dialog";
import type { TypeId } from "@diorama-server/core/type-ids";
import { onlineManager, useMutation } from "@tanstack/react-query";
import { Check, Lock, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { dialogStyles } from "../../shared/dialog.ts";
import { iconStyle } from "../../shared/icon.ts";
import type { DioramaSharing } from "../../shared/sharing.ts";
import { writeAppLink } from "../clipboard.ts";
import { notify } from "../toasts.tsx";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { GeneralAccess, GuestList, PeopleList } from "./access-lists.tsx";
import { everyone, roleOf } from "./access-subjects.ts";
import { AddPeople, usePersonSearch } from "./add-people.tsx";
import { touchTarget } from "./dialog-styles.ts";
import { InvitationList } from "./invitation-list.tsx";
import { Note } from "./note.tsx";
import { type Status, useAccessChanges } from "./use-access-changes.tsx";
import { type Invitations, useInvitations } from "./use-invitations.ts";
import { UserData } from "./user-data.tsx";

const styles = {
  ...dialogStyles,
  header: hstack({ gap: "4", alignItems: "flex-start", justify: "space-between", flexShrink: "0" }),
  title: css({
    fontSize: "heading-sm",
    lineHeight: "heading-sm",
    fontWeight: "semibold",
    overflowWrap: "anywhere",
    lineClamp: "2",
  }),
  close: cx(
    touchTarget({ reach: "medium" }),
    css({
      flexShrink: "0",
      marginBlock: "-1",
      marginInlineEnd: "-2",
    }),
  ),
  footer: hstack({ gap: "4", justify: "space-between", flexShrink: "0" }),
  status: css({ minWidth: "0", overflowWrap: "anywhere" }),
  copy: css({ flexShrink: "0" }),
  danger: css({ color: "text-danger" }),
  secondary: css({ color: "text-secondary" }),
  end: hstack({ justify: "flex-end" }),
  announcement: css({ srOnly: true }),
};

const offlineStatus: Status = {
  text: "You’re offline. You can change access when you’re back online.",
};

const copiedShownFor = Temporal.Duration.from({ seconds: 2 });

const subscribeToOnline = (onChange: () => void) => onlineManager.subscribe(onChange);
const isOnlineNow = () => onlineManager.isOnline();

const linkHint = (sharing: DioramaSharing, orgName: string) =>
  roleOf(sharing, everyone)
    ? `The link works for everyone at ${orgName}.`
    : sharing.entries.length + sharing.guests.length > 0
      ? "The link only works for people with access."
      : "The link only works for you.";

const CurrentAccess = ({
  dioramaId,
  orgName,
  disabled,
  onChangeGuest,
  invitations,
  ...list
}: Parameters<typeof PeopleList>[0] & {
  dioramaId: TypeId<"dio">;
  orgName: string;
  onChangeGuest: Parameters<typeof GuestList>[0]["onChange"];
  invitations: Invitations;
}) => {
  const guard = useStolenClickGuard();
  const isDisabled = guard === "waiting" || disabled;
  return (
    <>
      <PeopleList {...list} disabled={isDisabled} />
      {list.sharing.guests.length > 0 && (
        <GuestList
          guests={list.sharing.guests}
          disabled={isDisabled}
          fieldRef={list.fieldRef}
          onChange={onChangeGuest}
        />
      )}
      {list.sharing.invitations.length > 0 && (
        <InvitationList
          dioramaId={dioramaId}
          pending={list.sharing.invitations}
          invitations={invitations}
          disabled={isDisabled}
          fieldRef={list.fieldRef}
        />
      )}
      {list.sharing.org_kind === "team" && (
        <GeneralAccess
          sharing={list.sharing}
          orgName={orgName}
          disabled={isDisabled}
          onChange={(to) => {
            list.onChangeRole(everyone, to);
          }}
        />
      )}
    </>
  );
};

const CopyLink = ({ path, onFailed }: { path: string; onFailed: () => void }) => {
  const copying = useMutation({
    mutationFn: async () => writeAppLink(path),
    networkMode: "always",
    onError: onFailed,
  });
  const { isSuccess: copied, reset } = copying;
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(reset, copiedShownFor.total("milliseconds"));
    return () => {
      clearTimeout(timer);
    };
  }, [copied, reset]);
  return (
    <>
      <button
        type="button"
        className={cx(button(), touchTarget(), styles.copy)}
        onClick={() => {
          copying.mutate();
        }}
      >
        {copied ? <Check className={iconStyle} /> : <Lock className={iconStyle} />}
        {copied ? "Copied" : "Copy link"}
      </button>
      <output className={styles.announcement}>{copied && "Link copied"}</output>
    </>
  );
};

export const ShareDialog = ({
  dioramaId,
  title,
  linkPath,
  onClose,
}: {
  dioramaId: TypeId<"dio">;
  title: string;
  linkPath: string;
  onClose: () => void;
}) => {
  const popup = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const isOnline = useSyncExternalStore(subscribeToOnline, isOnlineNow, () => true);
  const search = usePersonSearch();
  const {
    list,
    refusal,
    sharing,
    addedIds,
    isSaving,
    status,
    setStatus,
    changeRole,
    changeGuest,
    add,
    show,
  } = useAccessChanges(dioramaId);
  const invitations = useInvitations(dioramaId, show);
  const disabled = !isOnline || isSaving || search.isPending || invitations.isChanging;

  const body = (): ReactNode => {
    if (refusal !== undefined) {
      return (
        <>
          <p className={styles.secondary}>{refusal}</p>
          <div className={styles.end}>
            <Dialog.Close className={cx(button(), touchTarget())}>Close</Dialog.Close>
          </div>
        </>
      );
    }
    if (!sharing && list.isError) {
      return (
        <>
          <Note problem role="alert">
            Couldn’t load who has access.
          </Note>
          <div className={styles.end}>
            <button
              type="button"
              className={cx(button(), touchTarget())}
              onClick={() => {
                list.refetch().catch(console.error);
              }}
            >
              Try again
            </button>
          </div>
        </>
      );
    }
    const orgName = withVisibleCharacters(sharing?.org_name ?? "");
    const shownStatus = !isOnline
      ? offlineStatus
      : invitations.isSending
        ? { text: "Sending…" }
        : status;
    return (
      <>
        <AddPeople
          dioramaId={dioramaId}
          sharing={sharing}
          search={search}
          disabled={disabled || !sharing}
          fieldRef={field}
          onAdd={add}
          invitations={invitations}
          onRefused={() => {
            list.refetch().catch(console.error);
          }}
        />
        {sharing ? (
          <>
            <CurrentAccess
              dioramaId={dioramaId}
              sharing={sharing}
              addedIds={addedIds}
              orgName={orgName}
              disabled={disabled}
              fieldRef={field}
              onChangeRole={changeRole}
              onChangeGuest={changeGuest}
              invitations={invitations}
            />
            <UserData
              dioramaId={dioramaId}
              place="sharing-dialog"
              disabled={!isOnline}
              onCleared={() => {
                setStatus({ text: "User data deleted." });
              }}
            />
            <div className={styles.footer}>
              <div className={styles.status}>
                <output className={shownStatus?.failed === true ? styles.danger : styles.secondary}>
                  {shownStatus ? shownStatus.text : linkHint(sharing, orgName)}
                </output>
              </div>
              <CopyLink
                path={linkPath}
                onFailed={() => {
                  setStatus({ text: "Couldn’t copy the link.", failed: true });
                }}
              />
            </div>
          </>
        ) : (
          <p className={styles.secondary}>Loading who has access…</p>
        )}
      </>
    );
  };

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (open) return;
        if (search.isPending) {
          notify("You closed the dialog before anyone was added", { type: "error" });
        }
        onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup
          ref={popup}
          className={styles.wideDialog}
          initialFocus={() =>
            // A focused field would open the on-screen keyboard.
            window.matchMedia("(pointer: coarse)").matches ? popup.current : field.current
          }
        >
          <div className={styles.header}>
            <Dialog.Title className={styles.title}>
              Share {withVisibleCharacters(title)}
            </Dialog.Title>
            <Dialog.Close
              className={cx(button({ size: "icon", variant: "ghost" }), styles.close)}
              aria-label="Close"
            >
              <X className={iconStyle} />
            </Dialog.Close>
          </div>
          {body()}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
