import type { DioramaAccess } from "../auth/authorization.ts";
import type { Principal, ProviderAccount } from "../auth/principal.ts";
import type { GuestRole } from "../auth/roles.ts";
import { hashSecret } from "../crypto/secrets.ts";
import { generateToken, isToken } from "../crypto/tokens.ts";
import { dioramaAuthorizer } from "../dioramas/diorama-authorizer.ts";
import type { DioramaStore } from "../dioramas/diorama-store.ts";
import type { EmailOutcome } from "../email/email-sender.ts";

import { invitationLimits } from "./invitation-limits.ts";
import type { AcceptOutcome, InvitationStore } from "./invitation-store.ts";

export type SendInvitation = (invitation: {
  to: string;
  inviterEmail: string;
  role: GuestRole;
  token: string;
}) => Promise<EmailOutcome>;

export const createInvitationService = ({
  dioramas,
  invitations,
  sendInvitation,
}: {
  dioramas: DioramaStore;
  invitations: InvitationStore;
  sendInvitation: SendInvitation;
}) => {
  const send = async (invitation: Parameters<SendInvitation>[0]) => {
    const tokenHash = hashSecret(invitation.token);
    const delivery = await sendInvitation(invitation);
    switch (delivery) {
      case "accepted":
        await invitations.markSent(tokenHash);
        return "sent" as const;
      case "undeliverable":
        await invitations.discard(tokenHash);
        return "undeliverable" as const;
      case "try-later":
        return "maybe-not-sent" as const;
      default:
        return delivery satisfies never;
    }
  };

  return (principal: Principal & ProviderAccount) => {
    const getAllowed = dioramaAuthorizer(dioramas, principal);

    const save = async (access: DioramaAccess<"share">, email: string, role: GuestRole) => {
      const sent = await invitations.countEmail(
        { kind: "sender", account: principal },
        invitationLimits.emailsFromOnePerson,
      );
      if (sent === "over-limit") return { outcome: "sender-limit" as const };
      if (await invitations.isOptedOut(email)) return { outcome: "undeliverable" as const };
      const received = await invitations.countEmail(
        { kind: "recipient", email },
        invitationLimits.emailsToOneAddress,
      );
      if (received === "over-limit") return { outcome: "recipient-limit" as const };

      const token = generateToken("invitation");
      const saved = await invitations.save(
        access,
        { tokenHash: hashSecret(token), email, role, lifetime: invitationLimits.lifetime },
        invitationLimits.guestsAndInvitations,
      );
      return saved.outcome === "saved" ? { ...saved, token } : saved;
    };

    return {
      invite: async (
        dioramaId: string,
        { emails, role }: { emails: readonly string[]; role: GuestRole },
      ) => {
        const access = await getAllowed(dioramaId, "share");
        if (access.outcome !== "allowed") return access;

        const inviterEmail = await invitations.verifiedEmailOf(principal.id);
        if (inviterEmail === undefined) {
          return {
            outcome: "invited" as const,
            deliveries: emails.map((email) => ({ email, outcome: "unverified-sender" as const })),
          };
        }

        const saved = [];
        for (const email of emails) {
          // oxlint-disable-next-line no-await-in-loop -- each one counts towards the next one's limits
          saved.push({ email, result: await save(access, email, role) });
        }
        const deliveries = await Promise.all(
          saved.map(async ({ email, result }) => ({
            email,
            outcome:
              result.outcome === "saved"
                ? await send({ to: email, inviterEmail, role, token: result.token })
                : result.outcome,
          })),
        );
        return { outcome: "invited" as const, deliveries };
      },

      remove: async (dioramaId: string, invitationId: string) => {
        const access = await getAllowed(dioramaId, "share");
        return access.outcome === "allowed" ? invitations.remove(access, invitationId) : access;
      },

      open: async (token: string) =>
        isToken("invitation", token) ? invitations.find(hashSecret(token), principal) : undefined,

      accept: async (token: string): Promise<AcceptOutcome> =>
        isToken("invitation", token)
          ? invitations.accept(hashSecret(token), principal)
          : { outcome: "not-usable" },
    };
  };
};
