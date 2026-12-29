import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { css } from "#styled-system/css";
import { flex } from "#styled-system/patterns";

import { type ClientName, clientLabel } from "../shared/connected-apps.ts";
import { iconStyle } from "../shared/icon.ts";
import { pillStyle } from "../shared/pill.ts";

import { AppFrame } from "./app-page.tsx";

const styles = {
  card: flex({
    direction: "column",
    gap: "4",
    padding: "6",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-secondary",
    borderRadius: "lg",
    _narrow: { padding: "4" },
  }),
  header: flex({ direction: "column", align: "center", gap: "2", textAlign: "center" }),
  icon: css({
    display: "grid",
    placeItems: "center",
    width: "8",
    height: "8",
    borderRadius: "md",
    background: "background-secondary",
    color: "text-secondary",
  }),
  heading: css({
    margin: "0",
    maxWidth: "full",
    fontSize: "heading-sm",
    lineHeight: "heading-sm",
    fontWeight: "semibold",
    overflowWrap: "anywhere",
  }),
  footnote: css({
    margin: "0",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
    textAlign: "center",
    overflowWrap: "anywhere",
  }),
};

export const ClientInHeading = ({ client }: { client: ClientName }) => (
  <bdi>{client.type === "unnamed" ? "an unnamed app" : clientLabel(client)}</bdi>
);

export const SignInCard = ({
  title,
  Icon,
  heading,
  client,
  footnote,
  children,
}: {
  title: string;
  Icon: LucideIcon;
  heading: ReactNode;
  client?: ClientName | undefined;
  footnote?: ReactNode;
  children: ReactNode;
}) => (
  <AppFrame title={title} width="card">
    <div className={styles.card}>
      <div className={styles.header}>
        <span className={styles.icon}>
          <Icon className={iconStyle} aria-hidden="true" />
        </span>
        <h1 className={styles.heading}>{heading}</h1>
        {client && client.type !== "verified-host" && <span className={pillStyle}>Unverified</span>}
      </div>
      {children}
      {footnote !== undefined && <p className={styles.footnote}>{footnote}</p>}
    </div>
  </AppFrame>
);
