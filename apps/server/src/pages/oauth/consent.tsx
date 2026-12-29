import { CircleAlert, Plug } from "lucide-react";
import type { ReactNode } from "react";
import { requestNotFound } from "waku/router/server";

import { css, cx } from "#styled-system/css";
import { flex, grid, hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { ApproveButton } from "../../browser/approve-button.tsx";
import { accountPath } from "../../components/account.tsx";
import { AppFrame } from "../../components/app-page.tsx";
import { pageContext } from "../../http/page-context.ts";
import {
  type ConsentBrowser,
  consentPath,
  type ConsentProps,
  otherAccountPath,
} from "../../http/pages.ts";
import { clientLabel } from "../../shared/connected-apps.ts";
import { iconStyle } from "../../shared/icon.ts";
import { pillStyle } from "../../shared/pill.ts";
import { CardRow, CardRows } from "../../shared/section.tsx";

const smallText = { fontSize: "text-xs", lineHeight: "text-xs" } as const;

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
  notice: hstack({
    gap: "2",
    alignItems: "flex-start",
    margin: "0",
    padding: "3",
    borderRadius: "md",
    background: "background-secondary",
  }),
  noticeIcon: cx(iconStyle, css({ flexShrink: "0", marginTop: "0.5" })),
  noticeText: css({ minWidth: "0", overflowWrap: "anywhere" }),
  account: hstack({ gap: "3", justify: "space-between" }),
  accountName: css({ minWidth: "0", overflowWrap: "anywhere" }),
  label: css(smallText, { color: "text-secondary" }),
  change: cx(button({ variant: "ghost" }), css({ flexShrink: "0" })),
  actions: grid({ columns: 2, gap: "2", "& > *": { justifyContent: "center" } }),
  footnote: css(smallText, {
    margin: "0",
    color: "text-secondary",
    textAlign: "center",
    overflowWrap: "anywhere",
  }),
};

const Notice = ({ children }: { children: ReactNode }) => (
  <p className={styles.notice}>
    <CircleAlert className={styles.noticeIcon} aria-hidden="true" />
    <span className={styles.noticeText}>{children}</span>
  </p>
);

const accountName = ({ email, subject }: ConsentProps["principal"]) => email ?? subject;

const AccountLink = () => (
  <a href={accountPath} target="_blank" rel="noopener noreferrer">
    account page
  </a>
);

const BrowserNotice = ({
  appName,
  browser,
  account,
}: {
  appName: string;
  browser: ConsentBrowser;
  account: string;
}) => {
  switch (browser.type) {
    case "already-signed-in":
      return null;
    case "just-signed-in":
      return (
        <Notice>
          This browser is now also signed in to {appName}. If you share this computer, sign out from
          your <AccountLink /> when you finish.
        </Notice>
      );
    case "signed-in-as-another":
      return (
        <Notice>
          Only this app will use {account}. This browser stays signed in as{" "}
          {accountName(browser.principal)}.
        </Notice>
      );
    default:
      return browser satisfies never;
  }
};

export default function ConsentPage() {
  const { appName, consent } = pageContext();
  if (!consent) {
    requestNotFound();
    return null;
  }
  const { consentId, client, returnsTo, principal, browser } = consent;
  const account = accountName(principal);
  const otherAccountUrl = `${otherAccountPath}?${new URLSearchParams({ consent_id: consentId }).toString()}`;
  return (
    <AppFrame title="Connect an app" width="card">
      <div className={styles.card}>
        <div className={styles.header}>
          <span className={styles.icon}>
            <Plug className={iconStyle} aria-hidden="true" />
          </span>
          <h1 className={styles.heading}>
            Connect <bdi>{client.type === "unnamed" ? "an unnamed app" : clientLabel(client)}</bdi>{" "}
            to {appName}?
          </h1>
          {client.type !== "verified-host" && <span className={pillStyle}>Unverified</span>}
        </div>
        <Notice>
          {client.type === "self-chosen" && "The app chose this name itself. "}
          {client.type === "unnamed" && "The app didn’t give a name. "}
          Allow it only if you just started connecting it.
        </Notice>
        <CardRows>
          <CardRow>
            <div className={styles.account}>
              <div className={styles.accountName}>
                <div className={styles.label}>Acts as</div>
                {account}
              </div>
              <a className={styles.change} href={otherAccountUrl} aria-label="Change account">
                Change
              </a>
            </div>
          </CardRow>
          <CardRow>
            <div className={styles.label}>It can</div>
            Read, create, change and delete dioramas and their data, and write, resolve and delete
            comments, as you
          </CardRow>
          <CardRow>
            <div className={styles.label}>It can’t</div>
            Change who a diorama is shared with
          </CardRow>
        </CardRows>
        <BrowserNotice appName={appName} browser={browser} account={account} />
        <form method="post" action={consentPath} className={styles.actions}>
          <input type="hidden" name="consent_id" value={consentId} />
          <button className={button()} type="submit" name="decision" value="deny">
            Deny
          </button>
          <ApproveButton />
        </form>
        <p className={styles.footnote}>
          You’ll return to {returnsTo.origin}
          {returnsTo.isThisComputer && ", an app on this computer"}. You can disconnect it at any
          time from{" "}
          {browser.type === "signed-in-as-another" ? (
            <>the account page of {account}</>
          ) : (
            <>
              your <AccountLink />
            </>
          )}
          .
        </p>
      </div>
    </AppFrame>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
