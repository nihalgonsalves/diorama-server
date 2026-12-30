import { Check, CircleAlert, X } from "lucide-react";
import type { ReactNode } from "react";
import { requestNotFound } from "waku/router/server";

import { css, cx } from "#styled-system/css";
import { grid, hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { accountName } from "../../auth/account-name.ts";
import { ApproveButton } from "../../browser/approve-button.tsx";
import { GuardedCheckbox } from "../../browser/guarded-checkbox.tsx";
import { ClientInHeading, SignInCard } from "../../components/sign-in-card.tsx";
import { pageContext } from "../../http/page-context.ts";
import { type ConsentBrowser, consentPath, otherAccountPath } from "../../http/pages.ts";
import { iconStyle } from "../../shared/icon.ts";
import { CardRow, CardRows } from "../../shared/section.tsx";
import { accountPath } from "../../shared/shell.ts";

const styles = {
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
  label: css({ color: "text-secondary", fontSize: "text-xs", lineHeight: "text-xs" }),
  change: cx(button({ variant: "ghost" }), css({ flexShrink: "0" })),
  permission: hstack({ gap: "3", alignItems: "flex-start" }),
  marker: grid({ flexShrink: "0", placeItems: "center", height: "[1lh]" }),
  choice: css({ cursor: "pointer" }),
  hint: css({ display: "block" }),
  actions: grid({ columns: 2, gap: "2", "& > *": { justifyContent: "center" } }),
};

const formId = "consent";
const sharingId = "shares-from-chat";

const Notice = ({ children }: { children: ReactNode }) => (
  <p className={styles.notice}>
    <CircleAlert className={styles.noticeIcon} aria-hidden="true" />
    <span className={styles.noticeText}>{children}</span>
  </p>
);

const Permission = ({ type, children }: { type: "can" | "cannot"; children: ReactNode }) => {
  const Icon = type === "can" ? Check : X;
  return (
    <CardRow>
      <div className={styles.permission}>
        <span className={styles.marker}>
          <Icon className={iconStyle} aria-hidden="true" />
        </span>
        <span>{children}</span>
      </div>
    </CardRow>
  );
};

const AccountLink = () => (
  <a href={accountPath} target="_blank" rel="noopener noreferrer">
    account page
  </a>
);

const withProvider = (account: string, provider: string | undefined) =>
  provider === undefined ? account : `${account} (${provider})`;

const BrowserNotice = ({
  appName,
  browser,
  account,
  showsProviders,
}: {
  appName: string;
  browser: ConsentBrowser;
  account: string;
  showsProviders: boolean;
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
          {withProvider(
            accountName(browser.principal),
            showsProviders ? browser.provider : undefined,
          )}
          .
        </Notice>
      );
    default:
      return browser satisfies never;
  }
};

export default async function ConsentPage() {
  const { appName, privacyUrl, consent, data } = pageContext();
  if (!consent) {
    requestNotFound();
    return null;
  }
  const { consentId, client, returnsTo, principal, provider, browser, offersSharingFromChat } =
    consent;
  const org = await data.orgOf(principal);
  const account = accountName(principal);
  const showsProviders = org.kind === "personal";
  const otherAccountUrl = `${otherAccountPath}?${new URLSearchParams({ consent_id: consentId }).toString()}`;
  return (
    <SignInCard
      title="Connect an app"
      Icon="connection"
      heading={
        <>
          Connect <ClientInHeading client={client} /> to {appName}?
        </>
      }
      client={client}
      footnote={
        <>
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
          {privacyUrl !== undefined && (
            <>
              {" "}
              See {appName}’s{" "}
              <a href={privacyUrl} target="_blank" rel="noopener noreferrer">
                privacy policy
              </a>
              .
            </>
          )}
        </>
      }
    >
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
              {showsProviders && provider !== undefined && (
                <div className={styles.label}>
                  {provider}
                  {consent.account === "new" && " · New\u00a0account"}
                </div>
              )}
            </div>
            <a className={styles.change} href={otherAccountUrl} aria-label="Change account">
              Change
            </a>
          </div>
        </CardRow>
        <Permission type="can">Read, create, change and delete dioramas and their data</Permission>
        <Permission type="can">Write, resolve and delete comments</Permission>
        {offersSharingFromChat ? (
          <CardRow>
            <label className={cx(styles.permission, styles.choice)} htmlFor={sharingId}>
              <span className={styles.marker}>
                <GuardedCheckbox
                  id={sharingId}
                  name="shares_from_chat"
                  form={formId}
                  autoComplete="off"
                />
              </span>
              <span>
                Share within {org.name}
                <span className={cx(styles.label, styles.hint)}>
                  The app must ask you first. Allow only if you trust it to.
                </span>
              </span>
            </label>
          </CardRow>
        ) : (
          <Permission type="cannot">Can’t change who a diorama is shared with</Permission>
        )}
      </CardRows>
      <BrowserNotice
        appName={appName}
        browser={browser}
        account={withProvider(account, showsProviders ? provider : undefined)}
        showsProviders={showsProviders}
      />
      <form id={formId} method="post" action={consentPath} className={styles.actions}>
        <input type="hidden" name="consent_id" value={consentId} />
        <button className={button()} type="submit" name="decision" value="deny">
          Deny
        </button>
        <ApproveButton />
      </form>
    </SignInCard>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
