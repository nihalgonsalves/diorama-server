import { isIP } from "node:net";

import ipaddr from "ipaddr.js";

/**
 * With `trustedProxyHops` proxies in front, the client is the address the outermost one saw:
 * that many entries from the right of X-Forwarded-For. Entries further left are client-supplied.
 */
export const forwardedClientAddress = (
  forwardedFor: string | undefined,
  trustedProxyHops: number,
) =>
  (forwardedFor ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "")
    .at(-trustedProxyHops);

/**
 * IPv6 hosts usually get a whole /64, so addresses in one /64 share a limit. Requests whose
 * address is unknown share one limit too, so a misconfiguration fails closed.
 */
export const rateLimitKey = (address: string | undefined) => {
  if (address === undefined || isIP(address) === 0) return "unknown";
  const parsed = ipaddr.process(address);
  if (!(parsed instanceof ipaddr.IPv6)) return parsed.toString();
  return `${ipaddr.IPv6.networkAddressFromCIDR(`${parsed.toString()}/64`).toString()}/64`;
};
