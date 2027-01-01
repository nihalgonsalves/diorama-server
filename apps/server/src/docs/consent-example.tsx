import { ConsentPermissions } from "../components/consent-permissions.tsx";
import { pageContext } from "../http/page-context.ts";
import { CardRows } from "../shared/section.tsx";

export const ConsentExample = () => (
  <CardRows>
    <ConsentPermissions org={{ kind: pageContext().orgKind, name: "Acme" }} />
  </CardRows>
);
