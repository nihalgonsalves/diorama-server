import { isCanonicalBase64Url } from "@diorama-server/core/crypto/encoding";
import { createKeyRing, type ServerSecrets } from "@diorama-server/core/crypto/keys";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";

import { isAllowedRedirectUri } from "./redirect-uris.ts";

export type RegisteredClient = {
  clientId: string;
  clientName: string | undefined;
  redirectUris: string[];
};

/** Small enough that a client id fits in the pending-login cookie with room to spare. */
export const registrationSchema = z.object({
  redirect_uris: z.array(z.string().max(200).refine(isAllowedRedirectUri)).min(1).max(4),
  client_name: z.string().max(100).optional(),
});

/**
 * Dynamic client registration without storage: the client id is the registration itself, as a
 * JWT signed with a server key.
 */
export const createClientIdCodec = (secrets: ServerSecrets) => {
  const keys = createKeyRing(secrets, "client-id");

  return {
    issue: async (registration: z.infer<typeof registrationSchema>) => {
      const { kid, key } = await keys.current();
      const issuedAt = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
      const clientId = await new SignJWT(registration)
        .setProtectedHeader({ alg: "HS256", kid })
        .setIssuedAt(issuedAt)
        .sign(key);
      return { clientId, issuedAt };
    },

    read: async (clientId: string): Promise<RegisteredClient | undefined> => {
      // jose accepts several spellings of one signature; a client must have exactly one id.
      if (!isCanonicalBase64Url(clientId.split(".").at(-1) ?? "")) return undefined;
      try {
        const { payload } = await jwtVerify(clientId, async ({ kid }) => keys.byKid(kid), {
          algorithms: ["HS256"],
        });
        const registration = registrationSchema.parse(payload);
        return {
          clientId,
          clientName: registration.client_name,
          redirectUris: registration.redirect_uris,
        };
      } catch {
        return undefined;
      }
    },
  };
};
