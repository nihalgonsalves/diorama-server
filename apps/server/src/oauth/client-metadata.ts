import { httpsDomainUrlSchema } from "@diorama-server/core/urls";
import { z } from "zod";

import { logger } from "../logger.ts";

import { isAllowedRedirectUri } from "./redirect-uris.ts";
import { FetchCapacityError, type JsonFetcher } from "./safe-fetch.ts";

export type MetadataDocumentClient = {
  clientId: string;
  clientName: string | undefined;
  redirectUris: string[];
};

/**
 * Clients are public here, so one that prefers another method must also list `none`, as ChatGPT
 * does: it then uses `none`, the only method this server advertises.
 */
const clientMetadataDocumentSchema = z
  .object({
    client_id: z.string(),
    client_name: z.string().max(200).optional(),
    redirect_uris: z.array(z.string().max(200).refine(isAllowedRedirectUri)).min(1).max(10),
    token_endpoint_auth_method: z.string().optional(),
    token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
    client_secret: z.never().optional(),
  })
  .refine(
    ({ token_endpoint_auth_method: method, token_endpoint_auth_methods_supported: supported }) =>
      method === undefined || method === "none" || supported?.includes("none") === true,
    "the client must be able to authenticate with none",
  );

export const isClientMetadataUrl = (clientId: string) => clientId.startsWith("https://");

const clientIdUrlPartsSchema = z.object({
  pathname: z.string().regex(/^\/./),
  search: z.literal(""),
  hash: z.literal(""),
  username: z.literal(""),
  password: z.literal(""),
});

/** draft-ietf-oauth-client-id-metadata-document §3, plus no query, so each client has one canonical id. */
const clientIdUrlSchema = httpsDomainUrlSchema()
  .max(512)
  .refine((value) => new URL(value).href === value, "must be in canonical form")
  .refine(
    (value) => clientIdUrlPartsSchema.safeParse(new URL(value)).success,
    "must have a path and no query, fragment or credentials",
  );

const successTtl = Temporal.Duration.from({ minutes: 10 });
const failureTtl = Temporal.Duration.from({ minutes: 1 });
const maxCachedClients = 1000;
const overCapacity = Symbol("over capacity");

export type ClientMetadataResolver = (
  clientId: string,
  options: { sentFor: string },
) => Promise<MetadataDocumentClient | undefined>;

/** A small document can have thousands of issues, and anybody can make the server fetch one. */
const withFewIssues = (error: unknown) =>
  error instanceof z.ZodError
    ? {
        name: error.name,
        issues: error.issues.slice(0, 5).map(({ path, message }) => ({ path, message })),
      }
    : error;

export const createClientMetadataResolver = (fetchJson: JsonFetcher): ClientMetadataResolver => {
  type CacheEntry = { client: MetadataDocumentClient | undefined; expiresAt: Temporal.Instant };
  const cache = new Map<string, CacheEntry>();

  const fetchClient = async (clientId: string, sentFor: string) => {
    try {
      const document = clientMetadataDocumentSchema.parse(
        await fetchJson(new URL(clientId), { sentFor }),
      );
      if (document.client_id !== clientId) return undefined;
      return {
        clientId,
        clientName: document.client_name,
        redirectUris: document.redirect_uris,
      };
    } catch (error) {
      logger.warn("A client metadata document could not be used", {
        clientId,
        error: withFewIssues(error),
      });
      return error instanceof FetchCapacityError ? overCapacity : undefined;
    }
  };

  const unexpired = (clientId: string) => {
    const entry = cache.get(clientId);
    return entry && Temporal.Instant.compare(entry.expiresAt, Temporal.Now.instant()) > 0
      ? entry
      : undefined;
  };

  return async (clientId, { sentFor }) => {
    if (!clientIdUrlSchema.safeParse(clientId).success) return undefined;
    const cached = unexpired(clientId);
    if (cached) return cached.client;

    // Lookups don't share a fetch: on Workers, a request can't wait for another request's I/O.
    const client = await fetchClient(clientId, sentFor);
    if (client === overCapacity || client === undefined) {
      const foundMeanwhile = unexpired(clientId)?.client;
      if (foundMeanwhile || client === overCapacity) return foundMeanwhile;
    }
    cache.delete(clientId);
    cache.set(clientId, {
      client,
      expiresAt: Temporal.Now.instant().add(client ? successTtl : failureTtl),
    });
    if (cache.size > maxCachedClients) {
      const [oldest] = cache.keys();
      if (oldest !== undefined) cache.delete(oldest);
    }
    return client;
  };
};
