const isLocalHost = (hostname: string) =>
  hostname === "localhost" ||
  hostname === "127.0.0.1" ||
  hostname === "[::1]" ||
  hostname.endsWith(".localhost");

/** Seeding signs in as a test user and publishes test pages: it must never reach a real server. */
export const requireLocalUrl = (text: string, what: string) => {
  const url = URL.parse(text);
  if (url === null || !isLocalHost(url.hostname) || url.username !== "" || url.password !== "") {
    throw new Error(`The ${what} must be on localhost, not ${text}`);
  }
  return url;
};
