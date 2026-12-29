import { createKeyRing, type ServerSecrets } from "@diorama-server/core/crypto/keys";
import { EncryptJWT, jwtDecrypt, type JWTPayload } from "jose";
import type { z } from "zod";

/** Encrypts values that open only under the subject and purpose that they were sealed for. */
export const createSealer = <Payload extends z.ZodType<JWTPayload>>(
  secrets: ServerSecrets,
  purpose: string,
  payloadSchema: Payload,
) => {
  const keys = createKeyRing(secrets, purpose);

  return {
    seal: async (subject: string, payload: z.output<Payload>, ttl?: Temporal.Duration) => {
      const { kid, key } = await keys.current();
      const token = new EncryptJWT(payload)
        .setProtectedHeader({ alg: "dir", enc: "A256GCM", kid })
        .setSubject(subject);
      if (ttl) {
        const expiresAt = Temporal.Now.instant().add(ttl);
        token.setExpirationTime(Math.floor(expiresAt.epochMilliseconds / 1000));
      }
      return token.encrypt(key);
    },

    open: async (
      subject: string,
      sealed: string,
    ): Promise<{ type: "opened"; payload: z.output<Payload> } | { type: "unreadable" }> => {
      try {
        const { payload } = await jwtDecrypt(sealed, async ({ kid }) => keys.byKid(kid), {
          subject,
          keyManagementAlgorithms: ["dir"],
          contentEncryptionAlgorithms: ["A256GCM"],
        });
        return { type: "opened", payload: payloadSchema.parse(payload) };
      } catch {
        return { type: "unreadable" };
      }
    },
  };
};
