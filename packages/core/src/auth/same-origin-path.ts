export const sameOriginPath = (value: string | undefined, origin: string | URL) => {
  const base = new URL(origin);
  const url = value === undefined ? null : URL.parse(value, base);
  if (url?.origin !== base.origin) return "/";
  // A path that starts with two slashes names another host when it is used as a link.
  return `${url.pathname.replace(/^\/+/, "/")}${url.search}${url.hash}`;
};
