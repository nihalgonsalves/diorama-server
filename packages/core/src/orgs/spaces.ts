import type { SharedRole } from "../auth/roles.ts";

export const spaceAudiences = ["group", "everyone"] as const;

export const spaceAudienceRole = "editor" satisfies SharedRole;
