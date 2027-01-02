import { requestNotFound } from "waku/router/server";

import { css, cx } from "#styled-system/css";
import { flex } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { SignInLayout } from "../../components/sign-in-layout.tsx";
import { pageContext } from "../../http/page-context.ts";
import type { ReviewSignInProps } from "../../http/pages.ts";
import { ErrorMessage } from "../../shared/error-message.tsx";
import { type ReviewSignInProblem, reviewSignInPagePath } from "../../shared/shell.ts";
import { TextField } from "../../shared/text-field.tsx";

const styles = {
  header: flex({ direction: "column", gap: "2" }),
  heading: css({ fontSize: "heading-lg", lineHeight: "heading-lg", fontWeight: "semibold" }),
  explanation: css({ color: "text-secondary" }),
  form: flex({ direction: "column", gap: "4" }),
  submit: css({ alignSelf: "flex-start" }),
};

const problemText: Record<ReviewSignInProblem, string> = {
  "wrong-login": "The username or password is wrong.",
  "too-many-attempts": "Too many attempts. Wait a minute, then try again.",
};

const wordingOf = (purpose: ReviewSignInProps["purpose"]) => {
  switch (purpose) {
    case "browser":
    case "mcp":
      return { heading: "Reviewer sign-in", submit: "Sign in", variant: "primary" } as const;
    case "confirm-account-deletion":
      return {
        heading: "Confirm that you want to delete this account",
        submit: "Delete account",
        variant: "danger",
      } as const;
    default:
      return purpose satisfies never;
  }
};

export default function ReviewSignInPage() {
  const { reviewSignIn } = pageContext();
  if (!reviewSignIn) {
    requestNotFound();
    return null;
  }
  const { state, purpose, problem } = reviewSignIn;
  const { heading, submit, variant } = wordingOf(purpose);
  return (
    <SignInLayout title={heading}>
      <div className={styles.header}>
        <h1 className={styles.heading}>{heading}</h1>
        <p className={styles.explanation}>Use the username and password that you were given.</p>
      </div>
      <form method="post" action={reviewSignInPagePath} className={styles.form}>
        <input type="hidden" name="state" value={state} />
        <TextField
          label="Username"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          required
        />
        <TextField
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
        <ErrorMessage message={problem && problemText[problem]} />
        <button type="submit" className={cx(button({ variant }), styles.submit)}>
          {submit}
        </button>
      </form>
    </SignInLayout>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
