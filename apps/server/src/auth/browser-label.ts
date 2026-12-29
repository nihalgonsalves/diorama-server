import { BROWSER_MAP, parse } from "bowser";

const knownBrowsers = new Set(Object.values(BROWSER_MAP));

export const browserLabel = (userAgent: string | undefined) => {
  if (!userAgent) return undefined;
  const { browser, os } = parse(userAgent);
  // Bowser names a browser that it doesn't know with text from the user agent.
  if (browser.name === undefined || !knownBrowsers.has(browser.name)) return undefined;
  return os.name === undefined ? browser.name : `${os.name} · ${browser.name}`;
};
