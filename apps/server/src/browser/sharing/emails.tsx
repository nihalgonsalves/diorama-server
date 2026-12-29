import { Fragment } from "react";

import { css } from "#styled-system/css";

import { withVisibleCharacters } from "../visible-characters.ts";

const emailStyle = css({ color: "text-primary", fontWeight: "medium" });

const andList = new Intl.ListFormat("en", { type: "conjunction" });

export const Emails = ({ emails }: { emails: readonly string[] }) =>
  andList.formatToParts(emails.map(withVisibleCharacters)).map(({ type, value }, index) =>
    type === "element" ? (
      <bdi key={value} className={emailStyle}>
        {value}
      </bdi>
    ) : (
      <Fragment key={`and-${String(index)}`}>{value}</Fragment>
    ),
  );
