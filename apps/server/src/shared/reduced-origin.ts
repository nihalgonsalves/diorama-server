export const maxReducedOriginLength = 170;

/** Two domain labels at most: a host sandbox's subdomain can identify an installation. */
export const reducedOriginPattern =
  /^(?:null|unknown|[a-z][a-z\d+.-]{0,31}:\/\/(?:localhost|(?!home\.arpa$|[^.]+\.(?:local|lan|internal|localhost)$)[a-z\d_-]{1,63}\.[a-z][a-z\d-]{1,62})?)$/;

/**
 * Leaves out IP addresses, names on a local network, and single names other than `localhost`, such
 * as the random host of a VS Code webview.
 */
export const reduceOrigin = (origin: string) => {
  if (origin === "null") return origin;
  const [, scheme, host = ""] = /^([^:]+):\/\/([^:/]*)/.exec(origin) ?? [];
  if (scheme === undefined) return "unknown";
  const candidates = [`${scheme}://${host.split(".").slice(-2).join(".")}`, `${scheme}://`];
  return candidates.find((candidate) => reducedOriginPattern.test(candidate)) ?? "unknown";
};
