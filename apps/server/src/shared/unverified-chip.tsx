import { css } from "#styled-system/css";

import type { ClientName } from "./connected-apps.ts";
import { pillStyles } from "./pill.ts";

const chipStyle = css(pillStyles, {
  borderColor: "background-warning",
  background: "background-warning",
  color: "text-warning",
});

export const UnverifiedChip = ({ client }: { client: ClientName }) =>
  client.type === "verified-host" ? null : (
    <span className={chipStyle}>
      {client.type === "self-chosen" ? "Unverified name" : "Unverified"}
    </span>
  );
