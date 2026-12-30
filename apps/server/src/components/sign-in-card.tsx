import { AppWindow, ArrowRight, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { css } from "#styled-system/css";
import { flex, hstack } from "#styled-system/patterns";

import illustration from "../assets/diorama.svg?inline";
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
  connection: hstack({ gap: "3", color: "text-secondary" }),
  party: css({
    display: "grid",
    placeItems: "center",
    padding: "2",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-secondary",
    borderRadius: "lg",
    background: "background-secondary",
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

export const UnverifiedPill = ({ client }: { client: ClientName }) =>
  client.type === "verified-host" ? null : <span className={pillStyle}>Unverified</span>;

const ConnectionIllustration = () => (
  <div className={styles.connection}>
    <span className={styles.party}>
      <AppWindow size={32} strokeWidth={1.5} aria-hidden="true" />
    </span>
    <ArrowRight className={iconStyle} aria-hidden="true" />
    <span className={styles.party}>
      <img src={illustration} width="32" height="32" alt="" />
    </span>
  </div>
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
  Icon: LucideIcon | "connection";
  heading: ReactNode;
  client?: ClientName | undefined;
  footnote?: ReactNode;
  children: ReactNode;
}) => (
  <AppFrame title={title} width="card">
    <div className={styles.card}>
      <div className={styles.header}>
        {Icon === "connection" ? (
          <ConnectionIllustration />
        ) : (
          <span className={styles.icon}>
            <Icon className={iconStyle} aria-hidden="true" />
          </span>
        )}
        <h1 className={styles.heading}>{heading}</h1>
        {client && <UnverifiedPill client={client} />}
      </div>
      {children}
      {footnote !== undefined && <p className={styles.footnote}>{footnote}</p>}
    </div>
  </AppFrame>
);
