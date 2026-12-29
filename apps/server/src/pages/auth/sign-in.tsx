import { Check } from "lucide-react";
import { requestNotFound } from "waku/router/server";

import { css, cx } from "#styled-system/css";
import { flex, hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { linkPreview, versionedImagePath } from "../../assets/app-images.ts";
import { KeepFragment } from "../../components/keep-fragment.tsx";
import { ProviderLogo } from "../../components/provider-logo.tsx";
import { ClientInHeading, UnverifiedPill } from "../../components/sign-in-card.tsx";
import { SignInLayout } from "../../components/sign-in-layout.tsx";
import { pageContext } from "../../http/page-context.ts";
import type { SignInProps } from "../../http/pages.ts";
import { iconStyle } from "../../shared/icon.ts";
import { pillStyle } from "../../shared/pill.ts";

const choiceLayout = css({
  flexWrap: "wrap",
  justifyContent: "space-between",
  paddingBlock: "2",
  whiteSpace: "normal",
});

const styles = {
  choices: flex({ direction: "column", gap: "2" }),
  provider: hstack({ gap: "2", minWidth: "0", overflowWrap: "anywhere" }),
  lastUsed: cx(pillStyle, css({ whiteSpace: "nowrap" })),
  signedOut: hstack({
    gap: "2",
    padding: "3",
    borderRadius: "md",
    background: "background-secondary",
  }),
  header: flex({ direction: "column", align: "flex-start", gap: "2" }),
  heading: css({
    fontSize: "heading-lg",
    lineHeight: "heading-lg",
    fontWeight: "semibold",
    overflowWrap: "anywhere",
  }),
  explanation: css({ color: "text-secondary", overflowWrap: "anywhere" }),
  icon: cx(iconStyle, css({ flexShrink: "0" })),
};

const Header = ({ choices, reason }: SignInProps) => {
  const { appName } = pageContext();
  const isOnAButton = (name: string) => choices.some((choice) => choice.name === name);
  switch (reason.type) {
    case "connecting":
      return (
        <div className={styles.header}>
          <h1 className={styles.heading}>
            Sign in to connect <ClientInHeading client={reason.client} /> to {appName}
          </h1>
          <UnverifiedPill client={reason.client} />
          <p className={styles.explanation}>Next, you choose whether to allow the app.</p>
        </div>
      );
    case "visiting":
    case "just-signed-out":
      return (
        <div className={styles.header}>
          <h1 className={styles.heading}>Sign in to {appName}</h1>
          {reason.signUp.type === "open" && (
            <p className={styles.explanation}>New here? Signing in creates your account.</p>
          )}
          {reason.signUp.type === "members-only" && !isOnAButton(reason.signUp.orgName) && (
            <p className={styles.explanation}>Use your {reason.signUp.orgName} account.</p>
          )}
        </div>
      );
    default:
      return reason satisfies never;
  }
};

const PreviewOfEveryLink = async () => {
  const { appName, publicUrl } = pageContext();
  const image = new URL(await versionedImagePath(linkPreview), publicUrl);
  return (
    <>
      <meta property="og:type" content="website" />
      <meta property="og:title" content={appName} />
      <meta property="og:image" content={image.href} />
      <meta property="og:image:width" content="1200" />
      <meta property="og:image:height" content="630" />
      <meta name="twitter:card" content="summary_large_image" />
    </>
  );
};

export default function SignInPage() {
  const { nonce, signIn } = pageContext();
  if (!signIn) {
    requestNotFound();
    return null;
  }
  const { choices, reason } = signIn;
  return (
    <SignInLayout title="Sign in">
      <PreviewOfEveryLink />
      <KeepFragment nonce={nonce} />
      {reason.type === "just-signed-out" && (
        <p className={styles.signedOut}>
          <Check className={styles.icon} aria-hidden="true" />
          You’re signed out.
        </p>
      )}
      <Header choices={choices} reason={reason} />
      <div className={styles.choices}>
        {choices.map(({ id, name, url, use }) => (
          <a
            key={id}
            href={url}
            className={cx(button(id === "oidc" ? { variant: "primary" } : {}), choiceLayout)}
          >
            <span className={styles.provider}>
              <ProviderLogo providerId={id} />
              Continue with {name}
            </span>
            {use === "last-used" && <span className={styles.lastUsed}>Last used</span>}
          </a>
        ))}
      </div>
    </SignInLayout>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
