import { AppPage } from "../components/app-page.tsx";
import { pageContext } from "../http/page-context.ts";

export default function UnsubscribedPage() {
  return (
    <AppPage title="Unsubscribed" heading="You won’t get any more invitations">
      <p>{pageContext().appName} won’t send invitations to this address again.</p>
    </AppPage>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
