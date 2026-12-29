import type { SharedRole } from "@diorama-server/core/auth/roles";
import { typeId } from "@diorama-server/core/type-ids";
import { apiPrefix } from "@diorama-server/server/shared/api";
import { dioramaSharingSchema } from "@diorama-server/server/shared/sharing";
import type { BrowserContext } from "@playwright/test";

import { appUrl, runSql } from "./stack.ts";

export type SharedWith = { people?: Record<string, SharedRole>; everyone?: SharedRole };

const cachedUserIds = new Map<string, string>();

/** Not through the app, which limits lookups by email. */
const findUserId = async (email: string) => {
  const cachedId = cachedUserIds.get(email);
  if (cachedId !== undefined) return cachedId;
  const id = await runSql("SELECT id FROM users WHERE email = :'email';", { email });
  if (id === "") throw new Error(`${email} hasn't signed in`);
  cachedUserIds.set(email, id);
  return id;
};

/** Each person must have signed in before. */
export const shareDiorama = async (
  owner: BrowserContext,
  dioramaId: string,
  { people = {}, everyone }: SharedWith,
) => {
  const call = async (method: "GET" | "POST" | "PUT", path: string, data?: unknown) => {
    const url = new URL(`${apiPrefix}/dioramas/${dioramaId}/sharing${path}`, appUrl).href;
    const response = await owner.request.fetch(url, {
      method,
      headers: { "sec-fetch-site": "same-origin" },
      data,
    });
    if (!response.ok()) throw new Error(`Sharing failed: ${await response.text()}`);
    const body: unknown = await response.json();
    return body;
  };
  const entries = await Promise.all(
    Object.entries(people).map(async ([email, role]) => ({
      subject: { kind: "person", user_id: typeId("usr", await findUserId(email)) },
      role,
    })),
  );
  const { version } = dioramaSharingSchema.parse(await call("GET", ""));
  await call("PUT", "", {
    base_version: version,
    entries: everyone ? [...entries, { subject: { kind: "everyone" }, role: everyone }] : entries,
  });
};
