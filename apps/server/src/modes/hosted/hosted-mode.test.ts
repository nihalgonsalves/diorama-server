import { createPostgresStores } from "@diorama-server/storage-postgres/stores";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { expect, it } from "vitest";

import { userFrom } from "../../oauth/upstream.ts";

import { createHostedMode } from "./hosted-mode.ts";

const getDb = useTestDatabase();

it.each([
  ["alice@gmail.com", true, true],
  ["alice@gmail.com", false, false],
  ["alice@company.example", true, false],
])(
  "a personal Google account's %s, which Google says is verified: %s, may invite: %s",
  async (email, email_verified, verified) => {
    const mode = await createHostedMode(createPostgresStores(getDb()).orgs);
    const user = userFrom({ iss: "https://accounts.google.com", sub: "1", email, email_verified });
    await expect(mode.decideAdmission(user, "sign-in")).resolves.toMatchObject({
      member: { identity: { emailVerified: verified } },
    });
  },
);
