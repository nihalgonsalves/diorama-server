import type { ReactNode } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";

import { pillStyle } from "../../shared/pill.ts";
import type { Person } from "../../shared/sharing.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { hintStyle } from "./dialog-styles.ts";

const styles = {
  avatar: css({
    display: "grid",
    placeItems: "center",
    flexShrink: "0",
    width: "8",
    height: "8",
    borderRadius: "full",
    background: "background-secondary",
    color: "text-secondary",
    fontWeight: "medium",
    "[data-raised] &": { background: "background-tertiary" },
  }),
  who: css({ flex: "1", minWidth: "0" }),
  nameLine: hstack({ gap: "2" }),
  name: css({ fontWeight: "medium", truncate: true }),
  detail: cx(hintStyle, css({ overflowWrap: "anywhere" })),
};

export const Avatar = ({ children }: { children: ReactNode }) => (
  <span className={styles.avatar} aria-hidden="true">
    {children}
  </span>
);

const initialOf = ({ name, email }: Person) =>
  /[\p{L}\p{N}]/u.exec(name ?? email ?? "")?.[0].toUpperCase() ?? "?";

const shownName = ({ name, email }: Person) =>
  withVisibleCharacters(name ?? email ?? "Someone without a name");

const shownEmail = ({ name, email }: Person) =>
  name === undefined ? undefined : email === undefined ? "No email" : withVisibleCharacters(email);

export const spokenName = (person: Person) =>
  [shownName(person), shownEmail(person)].filter((part) => part !== undefined).join(", ");

export const PersonLabel = ({
  person,
  you = false,
  detail,
}: {
  person: Person;
  you?: boolean;
  detail?: string | undefined;
}) => (
  <>
    <Avatar>{initialOf(person)}</Avatar>
    <div className={styles.who}>
      <div className={styles.nameLine}>
        <bdi className={styles.name} title={shownName(person)}>
          {shownName(person)}
        </bdi>
        {you && <span className={pillStyle}>You</span>}
      </div>
      <bdi className={styles.detail}>{shownEmail(person)}</bdi>
      {detail !== undefined && <span className={styles.detail}>{detail}</span>}
    </div>
  </>
);
