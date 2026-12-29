import {
  type ContentGrant,
  contentGrantHolderSchema,
} from "@diorama-server/core/content/content-store";
import { createKeyRing, type ServerSecrets } from "@diorama-server/core/crypto/keys";
import { frameAncestorsSchema } from "@diorama-server/protocol/frame-ancestors";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";

const sharedClaimsSchema = z.object({
  sub: z.uuid(),
  org: z.uuid(),
  hld: contentGrantHolderSchema,
  dio: z.uuid(),
  iat: z.int(),
  exp: z.int(),
});
const versionClaimsSchema = sharedClaimsSchema.extend({
  anc: frameAncestorsSchema.optional(),
  ver: z.uuid(),
});
const draftClaimsSchema = sharedClaimsSchema.extend({ dft: z.uuid() });
const claimsSchema = z.union([versionClaimsSchema, draftClaimsSchema]);

const claimsOfShown = (grant: ContentGrant) =>
  grant.kind === "draft"
    ? { dft: grant.draftId }
    : { ver: grant.versionId, anc: grant.frameAncestors };

export type IssuedGrant = ContentGrant & {
  issuedAt: Temporal.Instant;
  expiresAt: Temporal.Instant;
};

const toSeconds = (instant: Temporal.Instant) => Math.floor(instant.epochMilliseconds / 1000);
const fromSeconds = (seconds: number) => Temporal.Instant.fromEpochMilliseconds(seconds * 1000);

export const createGrantCookieSealer = (secrets: ServerSecrets) => {
  const keys = createKeyRing(secrets, "content-grant");

  return {
    seal: async (grant: IssuedGrant) => {
      const { kid, key } = await keys.current();
      return new SignJWT({
        org: grant.orgId,
        hld: grant.heldBy,
        dio: grant.dioramaId,
        ...claimsOfShown(grant),
      })
        .setProtectedHeader({ alg: "HS256", kid })
        .setSubject(grant.userId)
        .setIssuedAt(toSeconds(grant.issuedAt))
        .setExpirationTime(toSeconds(grant.expiresAt))
        .sign(key);
    },

    open: async (sealed: string): Promise<IssuedGrant | undefined> => {
      try {
        const { payload } = await jwtVerify(sealed, async ({ kid }) => keys.byKid(kid), {
          algorithms: ["HS256"],
        });
        const claims = claimsSchema.parse(payload);
        const grant = {
          userId: claims.sub,
          orgId: claims.org,
          heldBy: claims.hld,
          dioramaId: claims.dio,
          issuedAt: fromSeconds(claims.iat),
          expiresAt: fromSeconds(claims.exp),
        };
        return "dft" in claims
          ? { ...grant, kind: "draft", draftId: claims.dft }
          : {
              ...grant,
              kind: "version",
              versionId: claims.ver,
              frameAncestors: claims.anc,
            };
      } catch {
        return undefined;
      }
    },
  };
};

export type GrantCookieSealer = ReturnType<typeof createGrantCookieSealer>;
