import type { DioramaAccess } from "../auth/authorization.ts";
import type { Principal, ProviderAccount } from "../auth/principal.ts";
import type { GuestRole } from "../auth/roles.ts";
import { hashSecret } from "../crypto/secrets.ts";
import { generateToken, isToken } from "../crypto/tokens.ts";
import { dioramaAuthorizer } from "../dioramas/diorama-authorizer.ts";
import type { DioramaStore } from "../dioramas/diorama-store.ts";
import type { EmailOutcome } from "../email/email-sender.ts";
import { foldEmail } from "../email/fold-email.ts";

import { invitationLimits } from "./invitation-limits.ts";
import type { AcceptOutcome, InvitationStore } from "./invitation-store.ts";
import { needsInvitation } from "./needs-invitation.ts";
import type { SharingProposalStore } from "./proposal-store.ts";
import type { SharingStore } from "./sharing-store.ts";

export type SendInvitation = (invitation: {
  to: string;
  inviterEmail: string;
  role: GuestRole;
  token: string;
}) => Promise<EmailOutcome>;

type Invitees = { emails: readonly string[]; role: GuestRole };

export const createInvitationService = ({
  dioramas,
  invitations,
  proposals,
  sharing,
  sendInvitation,
}: {
  dioramas: DioramaStore;
  invitations: InvitationStore;
  proposals: SharingProposalStore;
  sharing: SharingStore;
  sendInvitation: SendInvitation;
}) => {
  const send = async (invitation: Parameters<SendInvitation>[0]) => {
    const tokenHash = hashSecret(invitation.token);
    const delivery = await sendInvitation(invitation);
    if (delivery === "accepted") await invitations.markSent(tokenHash);
    if (delivery === "undeliverable") await invitations.discard(tokenHash);
    return delivery;
  };

  return (principal: Principal & ProviderAccount) => {
    const getAllowed = dioramaAuthorizer(dioramas, principal);

    const save = async (access: DioramaAccess<"share">, email: string, role: GuestRole) => {
      const notSaved = { outcome: "not-saved" as const };
      const sent = await invitations.countEmail(
        { kind: "sender", account: principal },
        invitationLimits.emailsFromOnePerson,
      );
      if (sent === "over-limit" || (await invitations.isOptedOut(email))) return notSaved;
      const received = await invitations.countEmail(
        { kind: "recipient", email },
        invitationLimits.emailsToOneAddress,
      );
      if (received === "over-limit") return notSaved;

      const token = generateToken("invitation");
      const saved = await invitations.save(
        access,
        { tokenHash: hashSecret(token), email, role, lifetime: invitationLimits.lifetime },
        invitationLimits.guestsAndInvitations,
      );
      return saved.outcome === "saved" ? { ...saved, token } : notSaved;
    };

    const inviteAll = async (access: DioramaAccess<"share">, { emails, role }: Invitees) => {
      const inviterEmail = await invitations.verifiedEmailOf(principal.id);
      if (inviterEmail === undefined) return [...emails];

      const saved = [];
      for (const email of emails) {
        // oxlint-disable-next-line no-await-in-loop -- each one counts towards the next one's limits
        saved.push({ email, result: await save(access, email, role) });
      }
      const attempts = await Promise.all(
        saved.map(async ({ email, result }) => ({
          email,
          wasSent:
            result.outcome === "saved" &&
            (await send({ to: email, inviterEmail, role, token: result.token })) === "accepted",
        })),
      );
      return attempts.filter(({ wasSent }) => !wasSent).map(({ email }) => email);
    };

    return {
      invite: async (dioramaId: string, invitees: Invitees) => {
        const access = await getAllowed(dioramaId, "share");
        if (access.outcome !== "allowed") return access;
        return { outcome: "invited" as const, unsent: await inviteAll(access, invitees) };
      },

      approveProposal: async (
        dioramaId: string,
        proposalId: string,
        { emails, role }: Invitees,
      ) => {
        const access = await getAllowed(dioramaId, "share");
        if (access.outcome !== "allowed") return access;
        // Before the emails, so that only one of two approvals at once sends them.
        const decided = await proposals.decide(access, proposalId, "approved");
        if (decided.outcome !== "decided") return decided;

        const current = await sharing.getSharing(access);
        const known = {
          ownerEmail: current.owner.email,
          invitations: current.invitations.map((invitation) => ({
            email: invitation.email,
            role: invitation.role,
            wasSent: invitation.sentAt !== undefined,
          })),
        };
        const unsent = await inviteAll(access, {
          emails: emails.filter((email) => needsInvitation(email, role, known) === "needed"),
          role,
        });
        return { outcome: "invited" as const, unsent };
      },

      withoutKnown: async (emails: readonly string[]) => {
        const known = new Set(await invitations.findKnownEmails(principal.id, emails));
        return emails.filter((email) => !known.has(foldEmail(email)));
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
