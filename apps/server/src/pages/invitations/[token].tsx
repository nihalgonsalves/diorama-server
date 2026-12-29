import { Mail } from "lucide-react";
import type { PageProps } from "waku/router";
import { requestNotFound } from "waku/router/server";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { accountName } from "../../auth/account-name.ts";
import { AcceptInvitation } from "../../browser/invitations/accept-invitation.tsx";
import { roleText } from "../../browser/sharing/role-text.ts";
import { withVisibleCharacters } from "../../browser/visible-characters.ts";
import { AppPage } from "../../components/app-page.tsx";
import { SignInCard } from "../../components/sign-in-card.tsx";
import { signedInPageContext } from "../../http/page-context.ts";
import { invitationPath } from "../../shared/invitations.ts";
import { CardRow, CardRows } from "../../shared/section.tsx";
import { signInPath } from "../../shared/shell.ts";

const styles = {
  account: hstack({ gap: "3", justify: "space-between" }),
  text: css({ minWidth: "0", overflowWrap: "anywhere" }),
  label: css({ color: "text-secondary", fontSize: "text-xs", lineHeight: "text-xs" }),
  change: cx(button({ variant: "ghost" }), css({ flexShrink: "0" })),
};

export default async function InvitationPage({
  params: { token },
}: PageProps<"/invitations/[token]">) {
  const { principal, data } = signedInPageContext();
  const invitation = await data.invitation(principal, token);
  if (invitation.type === "not-offered") {
    requestNotFound();
    return null;
  }
  if (invitation.type === "not-usable") {
    return (
      <AppPage
        title="Invitation"
        heading="This invitation doesn’t work any more"
        principal={principal}
      >
        <p>
          It has expired, or someone used, replaced or removed it. If you accepted it already, the
          page is in <a href="/">your list</a>, under “Shared with me”.
        </p>
      </AppPage>
    );
  }

  const { title, role, inviterEmail, isOwn, provider } = invitation;
  return (
    <SignInCard
      title="Invitation"
      Icon={Mail}
      heading={
        isOwn ? (
          "This is your own invitation"
        ) : (
          <>
            <bdi>{withVisibleCharacters(inviterEmail ?? "Someone")}</bdi> invited you to a page
          </>
        )
      }
      footnote={
        isOwn
          ? "Only someone else can accept it."
          : "The owner of the page sees your name and email address."
      }
    >
      <CardRows>
        <CardRow>
          <div className={styles.text}>
            <div className={styles.label}>Page title, chosen by its owner</div>
            <bdi>{withVisibleCharacters(title ?? "Untitled")}</bdi>
          </div>
        </CardRow>
        <CardRow>
          <div className={styles.label}>Role</div>
          {roleText[role].label}
          <div className={styles.label}>{roleText[role].hint}</div>
        </CardRow>
        <CardRow>
          <div className={styles.account}>
            <div className={styles.text}>
              <div className={styles.label}>Your account</div>
              {accountName(principal)}
              {provider !== undefined && <div className={styles.label}>{provider}</div>}
            </div>
            <a
              className={styles.change}
              href={signInPath(invitationPath(token), undefined, "ask-which")}
              aria-label="Change account"
            >
              Change
            </a>
          </div>
        </CardRow>
      </CardRows>
      {!isOwn && <AcceptInvitation token={token} />}
    </SignInCard>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
