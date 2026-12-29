import { localhostAllowedHostnames } from "@modelcontextprotocol/server";

const loopbackHostnames = new Set(localhostAllowedHostnames());

export const isLoopbackHttp = (url: URL) =>
  url.protocol === "http:" && loopbackHostnames.has(url.hostname);

export const isAllowedRedirectUri = (value: string) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.hash !== "") return false;
  return url.protocol === "https:" || isLoopbackHttp(url);
};

/** RFC 8252 §7.3: native clients may pick any port for a loopback redirect at request time. */
export const redirectUriMatches = (registered: string, requested: string) => {
  if (registered === requested) return true;
  if (!URL.canParse(requested)) return false;
  const registeredUrl = new URL(registered);
  const requestedUrl = new URL(requested);
  if (!isLoopbackHttp(registeredUrl) || !isLoopbackHttp(requestedUrl)) return false;
  registeredUrl.port = "";
  requestedUrl.port = "";
  return registeredUrl.href === requestedUrl.href;
};
