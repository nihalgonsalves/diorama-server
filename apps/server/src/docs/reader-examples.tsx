import { AccessExample } from "../browser/docs/access-example.tsx";
import { MoveExample } from "../browser/docs/move-example.tsx";
import { ConsentPermissions } from "../components/consent-permissions.tsx";
import { pageContext } from "../http/page-context.ts";
import { CardRows } from "../shared/section.tsx";

const fictionalOrgName = "Acme";

const exampleReader = async () => {
  const { signedIn, orgKind, data } = pageContext();
  if (!signedIn) {
    return {
      person: { name: "Maya", email: "maya@example.com" },
      org: { kind: orgKind, name: fictionalOrgName },
    };
  }
  const { name, email } = signedIn.principal;
  return { person: { name, email }, org: await data.orgOf(signedIn.principal) };
};

export const ReaderAccessExample = async () => {
  const { person, org } = await exampleReader();
  return <AccessExample owner={person} orgName={org.name} />;
};

export const ReaderMoveExample = async () => {
  const { org } = await exampleReader();
  return <MoveExample orgName={org.kind === "team" ? org.name : fictionalOrgName} />;
};

export const ReaderConsentExample = async () => {
  const { appName, feedbackEnabled } = pageContext();
  const { org } = await exampleReader();
  return (
    <CardRows>
      <ConsentPermissions appName={appName} org={org} offersFeedback={feedbackEnabled} />
    </CardRows>
  );
};
