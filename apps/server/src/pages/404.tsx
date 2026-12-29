import { AppPage } from "../components/app-page.tsx";

export default function NotFoundPage() {
  return <AppPage title="Not found" heading="Not found" />;
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
