import { type DioramaAction, minimumRoles, roleAllows } from "./diorama-actions.ts";
import { type DioramaOwner, isOwnedBy } from "./diorama-owner.ts";
import type { Principal } from "./principal.ts";
import { type GuestRole, highestRole, type Role, type SharedRole } from "./roles.ts";
import type { BrowserSession } from "./session-store.ts";

export type Standing =
  | { kind: "member"; userId: string; sharedRoles: readonly SharedRole[] }
  | { kind: "guest"; userId: string; role: GuestRole };

export type AuthorizedDiorama = {
  id: string;
  orgId: string;
  owner: DioramaOwner;
  deletedAt?: Temporal.Instant | undefined;
  /** Read in the same statement as the diorama. */
  standing: Standing | undefined;
};

export const roleOn = (
  principal: Principal,
  { orgId, owner, standing }: AuthorizedDiorama,
): Role | undefined => {
  if (standing?.userId !== principal.id) return undefined;
  const isOwnOrg = orgId === principal.orgId;
  if (standing.kind === "guest") return isOwnOrg ? undefined : standing.role;
  if (!isOwnOrg) return undefined;
  return isOwnedBy({ owner }, principal.id) ? "owner" : highestRole(standing.sharedRoles);
};

/** Actions on deleted dioramas. Deleted dioramas allow no other actions. */
const deletedActions: ReadonlySet<DioramaAction> = new Set(["restore", "purge"]);

/** Proof that `authorize` allowed the action. Only `authorize` makes one. */
class DioramaAccess<
  Action extends DioramaAction,
  Diorama extends AuthorizedDiorama = AuthorizedDiorama,
> {
  readonly outcome = "allowed";
  // Private, so that neither an object literal nor a spread copy has this type.
  readonly #dioramaId: string;
  readonly action: Action;
  readonly diorama: Diorama;
  readonly principal: Principal;
  readonly role: Role;

  constructor(principal: Principal, action: Action, diorama: Diorama, role: Role) {
    this.#dioramaId = diorama.id;
    this.action = action;
    this.diorama = diorama;
    this.principal = principal;
    this.role = role;
  }

  get dioramaId() {
    return this.#dioramaId;
  }
}

export type { DioramaAccess };

export type NotFound = { outcome: "not-found" };
/** Only for people who can read the diorama. */
export type Forbidden = { outcome: "forbidden"; role: Role; minimumRole: Role };
export type Refusal = NotFound | Forbidden;

export const notFound: NotFound = { outcome: "not-found" };

/** Missing dioramas and unreadable ones look the same. Listing applies the same rules in the store query. */
export const authorize = <Action extends DioramaAction, Diorama extends AuthorizedDiorama>(
  principal: Principal,
  action: Action,
  diorama: Diorama | undefined,
): DioramaAccess<Action, Diorama> | Refusal => {
  const role = diorama && roleOn(principal, diorama);
  if (!role) return notFound;
  const isDeleted = diorama.deletedAt !== undefined;
  if (isDeleted !== deletedActions.has(action)) return notFound;
  if (roleAllows(role, action)) return new DioramaAccess(principal, action, diorama, role);
  return isDeleted ? notFound : { outcome: "forbidden", role, minimumRole: minimumRoles[action] };
};

/** Roles change only at sign-in, so this bounds how long a removed admin keeps theirs. */
const adminSignInLifetime = Temporal.Duration.from({ minutes: 5 });

export const authorizeOrg = (
  { principal, orgRole, signedInAt }: BrowserSession,
  orgId: string,
): "allowed" | "sign-in-again" | "refused" => {
  if (principal.orgId !== orgId || orgRole !== "admin") return "refused";
  const expiresAt = signedInAt.add(adminSignInLifetime);
  return Temporal.Instant.compare(Temporal.Now.instant(), expiresAt) < 0
    ? "allowed"
    : "sign-in-again";
};
