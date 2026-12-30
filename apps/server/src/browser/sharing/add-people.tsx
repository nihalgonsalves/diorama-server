import { guestRoleSchema, type SharedRole } from "@diorama-server/core/auth/roles";
import type { TypeId } from "@diorama-server/core/type-ids";
import { isDefinedError } from "@orpc/client";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, type RefObject, useId, useState } from "react";

import { css, cx } from "#styled-system/css";
import { hstack, vstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { focusRing } from "../../shared/focus-ring.ts";
import { locale } from "../../shared/locale.ts";
import {
  type DioramaSharing,
  type EmailMatch,
  maxEmailsPerSearch,
  type Person,
} from "../../shared/sharing.ts";
import { orpc } from "../api-client.ts";

import { roleOf, subjectOf } from "./access-changes.ts";
import { guestRoleOptions, RoleMenu, sharedRoleOptions } from "./choice-menu.tsx";
import { touchTarget } from "./dialog-styles.ts";
import { splitEmails } from "./email-list.ts";
import { Emails } from "./emails.tsx";
import { Note } from "./note.tsx";
import { PersonLabel, spokenName } from "./person-label.tsx";
import { roleText } from "./role-text.ts";
import type { Invitations } from "./use-invitations.ts";

const styles = {
  section: vstack({ alignItems: "stretch", gap: "2", flexShrink: "0" }),
  field: css({
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-primary",
    borderRadius: "lg",
    "&:has(textarea:focus-visible)": focusRing,
  }),
  emails: css({
    display: "block",
    width: "full",
    maxHeight: "[8rem]",
    paddingBlock: "2",
    paddingInline: "3",
    borderStyle: "none",
    outline: "none",
    background: "background-ghost",
    color: "inherit",
    font: "inherit",
    resize: "none",
    fieldSizing: "content",
    overflowWrap: "anywhere",
    _placeholder: { color: "text-secondary", opacity: "1" },
    // Safari on iOS zooms in on smaller text.
    _narrow: { fontSize: "text-md", lineHeight: "text-md" },
  }),
  actions: hstack({
    justify: "space-between",
    paddingInlineStart: "1",
    paddingInlineEnd: "2",
    paddingBottom: "2",
  }),
  notes: vstack({
    alignItems: "stretch",
    gap: "2",
    "&:empty": { position: "absolute" },
  }),
  choice: css({ padding: "3", borderRadius: "lg", background: "background-secondary" }),
  question: css({ color: "text-secondary", overflowWrap: "anywhere" }),
  people: css({ padding: "0", listStyle: "none" }),
  person: hstack({ gap: "3", paddingBlock: "2", _last: { paddingBottom: "0" } }),
  pick: css({ flexShrink: "0", background: "background-primary" }),
};

const takenRole = (sharing: DioramaSharing, person: Person) => {
  if (person.user_id === sharing.owner.user_id) return "Owner";
  const role = roleOf(sharing, subjectOf(person));
  return role && roleText[role].label;
};

const sortMatch = (sharing: DioramaSharing, { people }: EmailMatch) => {
  const [person] = people;
  if (person === undefined) return "unknown";
  if (people.every((each) => takenRole(sharing, each) !== undefined)) return "listed";
  return people.length === 1 && person.email_verified ? "found" : "unsure";
};

type Unresolved = {
  problem?: ReactNode;
  malformed: string[];
  listed: string[];
  unknown: string[];
  unsure: EmailMatch[];
};

const nothingUnresolved: Unresolved = { malformed: [], listed: [], unknown: [], unsure: [] };

export const usePersonSearch = () =>
  useMutation(orpc.sharing.findPeople.mutationOptions({ networkMode: "always" }));

const emailsOf = (matches: EmailMatch[] = []) => matches.map(({ email }) => email);

export const PersonChoice = ({
  match: { email, people },
  sharing,
  disabled,
  canPickListed = false,
  onPick,
}: {
  match: EmailMatch;
  sharing: DioramaSharing;
  disabled: boolean;
  canPickListed?: boolean;
  onPick: (person: Person) => void;
}) => (
  <div className={styles.choice} data-raised="">
    <p className={styles.question}>
      {people.length > 1 ? (
        <>
          {people.length} people use <Emails emails={[email]} />. Choose who you mean.
        </>
      ) : (
        <>
          Nobody has confirmed that <Emails emails={[email]} /> is theirs. Check that this is who
          you mean.
        </>
      )}
    </p>
    <ul className={styles.people}>
      {people.map((person) => {
        const taken = canPickListed ? undefined : takenRole(sharing, person);
        const joined = `Joined ${Temporal.Instant.from(person.member_since).toLocaleString(locale, { dateStyle: "long" })}`;
        const addLabel = person.email_verified ? "Add" : "Add anyway";
        return (
          <li key={person.user_id} className={styles.person}>
            <PersonLabel
              person={person}
              detail={
                people.length > 1 && !person.email_verified
                  ? `${joined}. Email not confirmed.`
                  : joined
              }
            />
            {taken ?? (
              <button
                type="button"
                className={cx(button(), touchTarget(), styles.pick)}
                aria-label={`${addLabel} ${spokenName(person)}`}
                aria-disabled={disabled}
                onClick={() => {
                  if (!disabled) onPick(person);
                }}
              >
                {addLabel}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  </div>
);

export const AddPeople = ({
  dioramaId,
  sharing,
  search,
  disabled,
  fieldRef,
  onAdd,
  onRefused,
  invitations,
}: {
  dioramaId: TypeId<"dio">;
  sharing: DioramaSharing | undefined;
  search: ReturnType<typeof usePersonSearch>;
  disabled: boolean;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  onAdd: (people: Person[], role: SharedRole) => void;
  onRefused: () => void;
  invitations: Invitations;
}) => {
  const notesId = useId();
  const [text, setText] = useState("");
  const [role, setRole] = useState<SharedRole>("viewer");
  const [unresolved, setUnresolved] = useState(nothingUnresolved);
  const { problem, malformed, listed, unknown, unsure } = unresolved;
  const [choice] = unsure;
  const isInviting = sharing?.org_kind === "personal";

  const keepInField = (next: Unresolved) => {
    setUnresolved(next);
    setText([...next.malformed, ...next.unknown, ...emailsOf(next.unsure)].join(", "));
  };

  const add = () => {
    if (disabled || !sharing) return;
    fieldRef.current?.focus();
    const typed = splitEmails(text);
    if (typed.emails.length > maxEmailsPerSearch) {
      const tooMany = `You can add up to ${String(maxEmailsPerSearch)} emails at once.`;
      setUnresolved({ ...nothingUnresolved, problem: tooMany });
      return;
    }
    if (typed.emails.length === 0) {
      setUnresolved({ ...nothingUnresolved, malformed: typed.malformed });
      return;
    }
    if (isInviting) {
      const isOwner = (email: string) => email.toLowerCase() === sharing.owner.email?.toLowerCase();
      const emails = typed.emails.filter((email) => !isOwner(email));
      keepInField({
        ...nothingUnresolved,
        malformed: typed.malformed,
        listed: typed.emails.filter(isOwner),
      });
      if (emails.length > 0) {
        invitations.send(
          { diorama_id: dioramaId, emails, role: guestRoleSchema.parse(role) },
          {
            onSuccess: ({ unsent }) => {
              setText([...typed.malformed, ...unsent].join(", "));
            },
            onError: () => {
              setText(text);
            },
          },
        );
      }
      return;
    }
    search.mutate(
      { diorama_id: dioramaId, emails: typed.emails },
      {
        onSuccess: ({ matches }) => {
          const sorted = Object.groupBy(matches, (match) => sortMatch(sharing, match));
          keepInField({
            malformed: typed.malformed,
            listed: emailsOf(sorted.listed),
            unknown: emailsOf(sorted.unknown),
            unsure: sorted.unsure ?? [],
          });
          const found = (sorted.found ?? []).flatMap(({ people }) => people);
          if (found.length > 0) onAdd(found, role);
        },
        onError: (error) => {
          const code = isDefinedError(error) ? error.code : undefined;
          if (code === "FORBIDDEN" || code === "NOT_FOUND") onRefused();
          setUnresolved({
            ...nothingUnresolved,
            problem:
              code === "TOO_MANY_REQUESTS"
                ? "You looked up too many emails. Wait a minute, then add these again."
                : "Couldn’t look up these emails. Try again.",
          });
        },
      },
    );
  };

  return (
    <div className={styles.section}>
      <div className={styles.field}>
        <textarea
          ref={fieldRef}
          className={styles.emails}
          rows={1}
          value={text}
          readOnly={search.isPending || invitations.isSending}
          aria-label={isInviting ? "Invite people by email" : "Add people by email"}
          placeholder="Add emails, separated by commas"
          aria-describedby={notesId}
          aria-invalid={problem !== undefined || malformed.length > 0 || unknown.length > 0}
          autoCapitalize="none"
          autoComplete="off"
          inputMode="email"
          spellCheck={false}
          onChange={(event) => {
            setText(event.target.value);
            setUnresolved(nothingUnresolved);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            add();
          }}
        />
        {text.trim() !== "" && (
          <div className={styles.actions}>
            <RoleMenu
              label="Role for the people you add"
              value={role}
              options={isInviting ? guestRoleOptions : sharedRoleOptions}
              align="start"
              disabled={disabled}
              onChange={setRole}
            />
            {!choice && (
              <button
                type="button"
                className={cx(button({ variant: "primary" }), touchTarget())}
                aria-disabled={disabled}
                onClick={add}
              >
                {isInviting ? "Invite" : "Add"}
              </button>
            )}
          </div>
        )}
      </div>
      <div id={notesId} className={styles.notes} aria-live="polite">
        {isInviting && text.trim() !== "" && (
          <Note>
            The email shows your address. Anyone with its link can accept it once, with any account.
          </Note>
        )}
        {problem !== undefined && <Note problem>{problem}</Note>}
        {malformed.length > 0 && (
          <Note problem>
            <Emails emails={malformed} />{" "}
            {malformed.length === 1
              ? "isn’t a full email address."
              : "aren’t full email addresses."}
          </Note>
        )}
        {listed.length > 0 && (
          <Note>
            <Emails emails={listed} />{" "}
            {listed.length === 1
              ? "already has access. Change the role in the list."
              : "already have access. Change their roles in the list."}
          </Note>
        )}
        {unknown.length > 0 && (
          <Note>
            <Emails emails={unknown} /> {unknown.length === 1 ? "hasn’t" : "haven’t"} signed in here
            yet. Ask them to sign in once, then add them.
          </Note>
        )}
        {choice && sharing && (
          <PersonChoice
            match={choice}
            sharing={sharing}
            disabled={disabled}
            onPick={(person) => {
              fieldRef.current?.focus();
              keepInField({ ...unresolved, unsure: unsure.slice(1) });
              onAdd([person], role);
            }}
          />
        )}
      </div>
    </div>
  );
};
