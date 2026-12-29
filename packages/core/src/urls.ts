import { z } from "zod";

const httpsProtocol = /^https$/;

// Parsed URLs have lowercase, punycoded hostnames, and IPv6 literals in brackets.
const label = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const topLevelDomain = "(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})";

export const hostnameRegex = new RegExp(
  `^(?:(?=.{1,253}$)${label}(?:\\.${label})*|\\[[0-9a-f:.]+\\])$`,
);

/** Excludes IP literals and single labels. */
const domainRegex = new RegExp(`^(?=.{1,253}$)(?:${label}\\.)+${topLevelDomain}$`);

export const domainNameSchema = z.string().toLowerCase().regex(domainRegex, "Not a domain name");

export const httpUrlSchema = ({ https = false }: { https?: boolean } = {}) =>
  z.url({
    protocol: https ? httpsProtocol : z.regexes.httpProtocol,
    hostname: hostnameRegex,
  });

export const httpsDomainUrlSchema = (error?: string) =>
  z.url({
    protocol: httpsProtocol,
    hostname: domainRegex,
    ...(error === undefined ? {} : { error }),
  });
