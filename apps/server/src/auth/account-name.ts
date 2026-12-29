import type { OrgMember } from "@diorama-server/core/auth/principal";

import { githubIssuer } from "../oauth/github.ts";

export const accountName = ({ issuer, subject, email, name }: OrgMember) =>
  email ?? (issuer === githubIssuer ? name : undefined) ?? subject;
