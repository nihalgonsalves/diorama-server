import { button } from "#styled-system/recipes";

import { AppPage } from "../components/app-page.tsx";

export default function SignedOutPage() {
  return (
    <AppPage title="Signed out" heading="You're signed out">
      <p>
        <a className={button({ variant: "primary" })} href="/">
          Sign in again
        </a>
      </p>
    </AppPage>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
