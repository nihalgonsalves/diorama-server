import type { OrgMember } from "@diorama-server/core/auth/principal";
import type { Services } from "@diorama-server/core/services";

import { findIssuer, type IdentityProviders } from "../oauth/providers.ts";

export const createInvitationData =
  ({
    invitationsFor,
    providers,
  }: {
    invitationsFor: Services["invitationsFor"];
    providers: IdentityProviders;
  }) =>
  async (principal: OrgMember, token: string) => {
    if (!invitationsFor) return { type: "not-offered" as const };
    const invitation = await invitationsFor(principal).open(token);
    if (!invitation) return { type: "not-usable" as const };
    const issuer = await findIssuer(providers, principal);
    return {
      type: "usable" as const,
      ...invitation,
      provider: issuer.type === "found" ? issuer.provider.name : undefined,
    };
  };

export type InvitationData = ReturnType<typeof createInvitationData>;
