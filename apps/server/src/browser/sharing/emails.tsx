import { Fragment } from "react";

import { css } from "#styled-system/css";

import { listFormat } from "../../shared/locale.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

const emailStyle = css({ color: "text-primary", fontWeight: "medium" });

export const Emails = ({ emails }: { emails: readonly string[] }) =>
  listFormat.formatToParts(emails.map(withVisibleCharacters)).map(({ type, value }, index) =>
    type === "element" ? (
      <bdi key={value} className={emailStyle}>
        {value}
      </bdi>
    ) : (
      <Fragment key={`and-${String(index)}`}>{value}</Fragment>
    ),
  );
