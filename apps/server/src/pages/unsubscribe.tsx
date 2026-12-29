import { MailX } from "lucide-react";
import type { PageProps } from "waku/router";

import { button } from "#styled-system/recipes";

import { withVisibleCharacters } from "../browser/visible-characters.ts";
import { AppPage } from "../components/app-page.tsx";
import { SignInCard } from "../components/sign-in-card.tsx";
import { pageContext } from "../http/page-context.ts";
import { unsubscribePath } from "../shared/invitations.ts";

export default async function UnsubscribePage({ query }: PageProps<"/unsubscribe">) {
  const { appName, data } = pageContext();
  const token = new URLSearchParams(query).get("token") ?? "";
  const email = await data.unsubscribingEmail(token);
  if (email === undefined) {
    return <AppPage title="Link doesn’t work" heading="This link doesn’t work" />;
  }
  return (
    <SignInCard title="Stop invitations" Icon={MailX} heading="Stop getting invitations?">
      <p>
        {appName} won’t send any more invitations to <bdi>{withVisibleCharacters(email)}</bdi>,
        whoever they’re from.
      </p>
      <form
        method="post"
        action={`${unsubscribePath}?${new URLSearchParams({ token }).toString()}`}
      >
        <button className={button({ variant: "primary" })} type="submit">
          Don’t send me any more invitations
        </button>
      </form>
    </SignInCard>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
