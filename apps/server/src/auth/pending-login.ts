import type { ServerSecrets } from "@diorama-server/core/crypto/keys";
import { z } from "zod";

import { createSealer } from "./sealer.ts";

const continuationSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("mcp"),
    request: z.object({
      clientId: z.string(),
      redirectUri: z.string(),
      codeChallenge: z.string(),
      state: z.string().optional(),
      resource: z.string(),
    }),
  }),
  z.object({ kind: z.literal("browser"), returnTo: z.string() }),
  z.object({ kind: z.literal("confirm-account-deletion"), sessionIdHash: z.string() }),
]);

export type SignInContinuation = z.infer<typeof continuationSchema>;

const pendingLoginSchema = z.object({
  providerId: z.string(),
  continuation: continuationSchema,
  upstreamChecks: z.object({
    codeVerifier: z.string(),
    nonce: z.string().optional(),
    offlineAccess: z.enum(["requested", "not-requested"]),
    account: z.enum(["any", "ask-which"]),
  }),
});

type PendingUpstreamLogin = z.infer<typeof pendingLoginSchema>;

/** Browsers drop cookies over 4096 bytes, including the name and attributes. */
const maxSealedLength = 3800;

/**
 * Pending upstream logins live in an encrypted cookie, so starting a sign-in writes nothing
 * to the database. The login id is the subject, so a cookie only opens under its own name.
 */
export const createPendingLoginSealer = (secrets: ServerSecrets) => {
  const sealer = createSealer(secrets, "pending-login", pendingLoginSchema);

  return {
    seal: async (
      loginId: string,
      login: PendingUpstreamLogin,
      ttl: Temporal.Duration,
    ): Promise<{ type: "sealed"; sealed: string } | { type: "too-large-for-cookie" }> => {
      const sealed = await sealer.seal(loginId, login, ttl);
      return sealed.length <= maxSealedLength
        ? { type: "sealed", sealed }
        : { type: "too-large-for-cookie" };
    },

    open: async (loginId: string, sealed: string): Promise<PendingUpstreamLogin | undefined> => {
      const opened = await sealer.open(loginId, sealed);
      return opened.type === "opened" ? opened.payload : undefined;
    },
  };
};
