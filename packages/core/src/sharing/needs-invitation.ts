import { type GuestRole, hasRole } from "../auth/roles.ts";
import { foldEmail } from "../email/fold-email.ts";

type Invited = { email: string; role: GuestRole; wasSent: boolean };

/** Guests get another one: someone else may have accepted the invitation to their address. */
export const needsInvitation = (
  email: string,
  role: GuestRole,
  { ownerEmail, invitations }: { ownerEmail: string | undefined; invitations: readonly Invited[] },
) => {
  const isSame = (other: string) => foldEmail(other) === foldEmail(email);
  if (ownerEmail !== undefined && isSame(ownerEmail)) return "own-address";
  return invitations.some(
    (invited) => isSame(invited.email) && invited.wasSent && hasRole(invited.role, role),
  )
    ? "already-invited"
    : "needed";
};
