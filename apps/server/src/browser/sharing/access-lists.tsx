import { type GuestRole, hasRole, type SharedRole } from "@diorama-server/core/auth/roles";
import { Building2, Lock } from "lucide-react";
import { type RefObject, useEffectEvent, useId, useLayoutEffect, useRef } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";

import { iconStyle } from "../../shared/icon.ts";
import type { AccessSubject, DioramaSharing, Guest, Person } from "../../shared/sharing.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { everyone, roleOf } from "./access-subjects.ts";
import {
  ChoiceMenu,
  type ChoiceMenuProps,
  guestRoleOptions,
  RoleMenu,
  sharedRoleOptions,
} from "./choice-menu.tsx";
import { hintStyle, touchTarget } from "./dialog-styles.ts";
import { Avatar, PersonLabel, spokenName } from "./person-label.tsx";
import { roleText } from "./role-text.ts";

const styles = {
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
  guests: css({ flexShrink: "0" }),
  guestList: css({ listStyle: "none", maxHeight: "[12rem]", overflowY: "auto" }),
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
};

const peopleWithoutScroll = 2;
const peopleWithoutCount = 8;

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

const roleMenusBesides = (row: Element) => {
  const rows = [...(row.parentElement?.children ?? [])];
  const index = rows.indexOf(row);
  return [...rows.slice(index + 1), ...rows.slice(0, index).toReversed()].flatMap(
    (other) => other.querySelector("button") ?? [],
  );
};

const PersonRow = <Role extends SharedRole>({
  person,
  role,
  detail,
  options,
  disabled,
  fieldRef,
  onChange,
}: {
  person: Person;
  detail?: string | undefined;
  role: Role;
  options: ChoiceMenuProps<Role>["options"];
  disabled: boolean;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  onChange: (to: Role | undefined) => void;
}) => {
  const row = useRef<HTMLLIElement>(null);
  const keepFocusOnRemoval = useEffectEvent(() => {
    const removed = row.current;
    if (!removed) return;
    const targets = [...roleMenusBesides(removed), fieldRef.current];
    // Other rows removed in the same update are still in the document until it ends.
    queueMicrotask(() => {
      if (removed.isConnected || document.activeElement !== document.body) return;
      targets.find((target) => target?.isConnected)?.focus();
    });
  });
  useLayoutEffect(
    () => () => {
      keepFocusOnRemoval();
    },
    [],
  );
  return (
    <li ref={row} className={styles.person}>
      <PersonLabel person={person} detail={detail} />
      <RoleMenu
        label={`Role for ${spokenName(person)}`}
        value={role}
        options={options}
        disabled={disabled}
        onChange={onChange}
        onRemove={() => {
          onChange(undefined);
        }}
      />
    </li>
  );
};

export const PeopleList = ({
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
            person={entry.subject}
            role={entry.role}
            options={sharedRoleOptions}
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

const invitedAs = ({ email, invited_email: invited }: Guest) =>
  invited === undefined || invited.toLowerCase() === email?.toLowerCase()
    ? undefined
    : `Invited as ${withVisibleCharacters(invited)}`;

export const GuestList = ({
  guests,
  disabled,
  fieldRef,
  onChange,
}: {
  guests: readonly Guest[];
  disabled: boolean;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  onChange: (userId: Guest["user_id"], to: GuestRole | undefined) => void;
}) => {
  const headingId = useId();
  return (
    <section className={styles.guests}>
      <h3 id={headingId} className={styles.count}>
        Guests from outside your organisation
      </h3>
      <ul aria-labelledby={headingId} className={styles.guestList}>
        {guests.map((guest) => (
          <PersonRow
            key={guest.user_id}
            person={guest}
            detail={invitedAs(guest)}
            role={guest.role}
            options={guestRoleOptions}
            disabled={disabled}
            fieldRef={fieldRef}
            onChange={(to) => {
              onChange(guest.user_id, to);
            }}
          />
        ))}
      </ul>
    </section>
  );
};

export const GeneralAccess = ({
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
            options={sharedRoleOptions}
            disabled={disabled}
            onChange={onChange}
          />
        </div>
      )}
    </div>
  );
};
