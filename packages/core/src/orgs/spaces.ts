import type { HeldRole } from "../auth/roles.ts";

export const spaceAudiences = ["group", "everyone"] as const;

export const spaceAudienceRole = "manager" satisfies HeldRole;
