import { LogIn, Plug } from "lucide-react";
import { requestNotFound } from "waku/router/server";

import { css, cx } from "#styled-system/css";
import { flex, hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { ProviderLogo } from "../../components/provider-logo.tsx";
import { ClientInHeading, SignInCard } from "../../components/sign-in-card.tsx";
import { pageContext } from "../../http/page-context.ts";
import { pillStyle } from "../../shared/pill.ts";

const styles = {
  choices: flex({ direction: "column", gap: "2" }),
  choice: cx(
    button(),
    css({
      flexWrap: "wrap",
      justifyContent: "space-between",
      paddingBlock: "2",
      whiteSpace: "normal",
    }),
  ),
  provider: hstack({ gap: "2", minWidth: "0" }),
  lastUsed: cx(pillStyle, css({ whiteSpace: "nowrap" })),
};

export default function LoginPage() {
  const { appName, signIn } = pageContext();
  if (!signIn) {
    requestNotFound();
    return null;
  }
  const { choices, connecting } = signIn;
  return (
    <SignInCard
      title="Sign in"
      Icon={connecting ? Plug : LogIn}
      heading={
        connecting ? (
          <>
            Sign in to connect <ClientInHeading client={connecting} /> to {appName}
          </>
        ) : (
          `Sign in to ${appName}`
        )
      }
      client={connecting}
      footnote={connecting && "Next, you choose whether to allow the app."}
    >
      <div className={styles.choices}>
        {choices.map(({ id, name, url, use }) => (
          <a key={id} href={url} className={styles.choice}>
            <span className={styles.provider}>
              <ProviderLogo providerId={id} />
              Continue with {name}
            </span>
            {use === "last-used" && <span className={styles.lastUsed}>Last used</span>}
          </a>
        ))}
      </div>
    </SignInCard>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
