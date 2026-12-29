import { Dialog } from "@base-ui/react/dialog";
import { hasRole, type SharedRole } from "@diorama-server/core/auth/roles";
import type { TypeId } from "@diorama-server/core/type-ids";
import { onlineManager, useMutation } from "@tanstack/react-query";
import { Building2, Check, Lock, X } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { dialogStyles } from "../../shared/dialog.ts";
import { iconStyle } from "../../shared/icon.ts";
import type { AccessSubject, DioramaSharing } from "../../shared/sharing.ts";
import { writeAppLink } from "../clipboard.ts";
import { notify } from "../toasts.tsx";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { roleOf } from "./access-changes.ts";
import { AddPeople, usePersonSearch } from "./add-people.tsx";
import { ChoiceMenu, RoleMenu } from "./choice-menu.tsx";
import { hintStyle, touchTarget } from "./dialog-styles.ts";
import { Note } from "./note.tsx";
import { Avatar, PersonLabel, spokenName } from "./person-label.tsx";
import { roleText } from "./role-text.ts";
import { everyone, type Status, useAccessChanges } from "./use-access-changes.tsx";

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
  count: cx(hintStyle, css({ flexShrink: "0" })),
  people: css({
    flexShrink: "0",
    // So that scrolling doesn't cut off the focus rings.
    marginTop: "-2",
    marginBottom: "-4",
    marginInline: "-6",
    paddingBottom: "4",
    paddingInline: "6",
    listStyle: "none",
    _narrow: { marginInline: "-4", paddingInline: "4" },
    "&[data-may-scroll]": {
      flexShrink: "1",
      minHeight: "[9rem]",
      overflowY: "auto",
      maskImage: "[linear-gradient(to top, transparent, black token(spacing.6))]",
    },
  }),
  person: hstack({ gap: "3", paddingBlock: "2" }),
  owner: css({
    flexShrink: "0",
    paddingInlineEnd: "[calc(token(spacing.4) + token(spacing.1))]",
    color: "text-secondary",
    _narrow: { paddingBlock: "3" },
  }),
  general: hstack({
    gap: "3",
    flexShrink: "0",
    paddingTop: "4",
    borderTopWidth: "regular",
    borderTopStyle: "solid",
    borderTopColor: "border-secondary",
    "&[data-everyone]": { alignItems: "flex-start" },
  }),
  scopeAndHint: css({ flex: "1", minWidth: "0" }),
  scope: cx(
    touchTarget({ reach: "large" }),
    css({
      maxWidth: "full",
      marginInlineStart: "-1",
      paddingBlock: "0",
      paddingInline: "1",
      color: "text-primary",
      textAlign: "start",
      whiteSpace: "normal",
      overflowWrap: "anywhere",
    }),
  ),
  everyoneRole: css({ marginTop: "-1", _narrow: { marginTop: "-3" } }),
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

const peopleWithoutScroll = 2;
const peopleWithoutCount = 8;
const copiedShownMs = 2_000;

const subscribeToOnline = (onChange: () => void) => onlineManager.subscribe(onChange);
const isOnlineNow = () => onlineManager.isOnline();

const linkHint = (sharing: DioramaSharing, orgName: string) =>
  roleOf(sharing, everyone)
    ? `The link works for everyone at ${orgName}.`
    : sharing.entries.length > 0
      ? "The link only works for people with access."
      : "The link only works for you.";

type PersonEntry = { subject: Extract<AccessSubject, { kind: "person" }>; role: SharedRole };

const peopleIn = ({ entries }: DioramaSharing, addedIds: readonly string[]): PersonEntry[] => {
  const people = entries.flatMap(({ subject, role }) =>
    subject.kind === "person" ? [{ subject, role }] : [],
  );
  const { added = [], others = [] } = Object.groupBy(people, ({ subject }) =>
    addedIds.includes(subject.user_id) ? "added" : "others",
  );
  return [...added, ...others];
};

const roleMenuIn = (row: Element | null | undefined) => row?.querySelector("button");

const PersonRow = ({
  entry: { subject, role },
  disabled,
  fieldRef,
  onChange,
}: {
  entry: PersonEntry;
  disabled: boolean;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  onChange: (to: SharedRole | undefined) => void;
}) => {
  const row = useRef<HTMLLIElement>(null);
  const nextFocus = () =>
    roleMenuIn(row.current?.nextElementSibling) ??
    roleMenuIn(row.current?.previousElementSibling) ??
    fieldRef.current;
  const moveFocusOnRemoval = useEffectEvent(() => {
    if (row.current?.contains(document.activeElement) === true) nextFocus()?.focus();
  });
  useLayoutEffect(
    () => () => {
      moveFocusOnRemoval();
    },
    [],
  );
  return (
    <li ref={row} className={styles.person}>
      <PersonLabel person={subject} />
      <RoleMenu
        label={`Role for ${spokenName(subject)}`}
        value={role}
        disabled={disabled}
        onChange={onChange}
        removal={{
          nextFocus,
          onRemove: () => {
            onChange(undefined);
          },
        }}
      />
    </li>
  );
};

const PeopleList = ({
  sharing,
  addedIds,
  disabled,
  fieldRef,
  onChangeRole,
}: {
  sharing: DioramaSharing;
  addedIds: readonly string[];
  disabled: boolean;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  onChangeRole: (subject: AccessSubject, to: SharedRole | undefined) => void;
}) => {
  const people = peopleIn(sharing, addedIds);
  const count = people.length + 1;
  return (
    <>
      {count > peopleWithoutCount && <p className={styles.count}>{count} people with access</p>}
      <ul
        className={styles.people}
        aria-label="People with access"
        data-may-scroll={people.length > peopleWithoutScroll ? "" : undefined}
      >
        <li className={styles.person}>
          <PersonLabel person={sharing.owner} you />
          <span className={styles.owner}>Owner</span>
        </li>
        {people.map((entry) => (
          <PersonRow
            key={entry.subject.user_id}
            entry={entry}
            disabled={disabled}
            fieldRef={fieldRef}
            onChange={(to) => {
              onChangeRole(entry.subject, to);
            }}
          />
        ))}
      </ul>
    </>
  );
};

const GeneralAccess = ({
  sharing,
  orgName,
  disabled,
  onChange,
}: {
  sharing: DioramaSharing;
  orgName: string;
  disabled: boolean;
  onChange: (to: SharedRole | undefined) => void;
}) => {
  const role = roleOf(sharing, everyone);
  const raisesSomeone =
    role !== undefined && sharing.entries.some((entry) => !hasRole(entry.role, role));
  return (
    <div className={styles.general} data-everyone={role && ""}>
      <Avatar>{role ? <Building2 className={iconStyle} /> : <Lock className={iconStyle} />}</Avatar>
      <div className={styles.scopeAndHint}>
        <ChoiceMenu
          label="General access"
          className={styles.scope}
          value={role ? "everyone" : "added"}
          options={[
            { value: "added", label: "Only people you add" },
            { value: "everyone", label: `Everyone at ${orgName}` },
          ]}
          align="start"
          disabled={disabled}
          onChange={(scope) => {
            onChange(scope === "everyone" ? "viewer" : undefined);
          }}
        />
        {role && (
          <span className={hintStyle}>
            {roleText[role].everyoneHint}
            {raisesSomeone && " This includes the people above."}
          </span>
        )}
      </div>
      {role && (
        <div className={styles.everyoneRole}>
          <RoleMenu
            label={`Role for everyone at ${orgName}`}
            value={role}
            disabled={disabled}
            onChange={onChange}
          />
        </div>
      )}
    </div>
  );
};

const CurrentAccess = ({
  orgName,
  disabled,
  ...list
}: Parameters<typeof PeopleList>[0] & { orgName: string }) => {
  const guard = useStolenClickGuard();
  const isDisabled = guard === "waiting" || disabled;
  return (
    <>
      <PeopleList {...list} disabled={isDisabled} />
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
    const timer = setTimeout(reset, copiedShownMs);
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
  const { list, refusal, sharing, addedIds, isSaving, status, setStatus, changeRole, add } =
    useAccessChanges(dioramaId);
  const disabled = !isOnline || isSaving || search.isPending;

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
    const shownStatus = isOnline ? status : offlineStatus;
    return (
      <>
        <AddPeople
          dioramaId={dioramaId}
          sharing={sharing}
          search={search}
          disabled={disabled || !sharing}
          fieldRef={field}
          onAdd={add}
          onRefused={() => {
            list.refetch().catch(console.error);
          }}
        />
        {sharing ? (
          <>
            <CurrentAccess
              sharing={sharing}
              addedIds={addedIds}
              orgName={orgName}
              disabled={disabled}
              fieldRef={field}
              onChangeRole={changeRole}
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
