import { parse } from "bowser";

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- only interfaces merge
  interface Navigator {
    /** Chromium 158 and later: https://wicg.github.io/install-element/ */
    install?: (options: { manifest: string }) => Promise<unknown>;
  }
}

export type ManualInstallMethod = "ios-safari" | "mac-safari" | "android-chrome";

export type InstallMethod = "prompt" | ManualInstallMethod | "unavailable";

export const installMethod = (): InstallMethod => {
  if (navigator.install !== undefined) return "prompt";
  const isInstalledApp = matchMedia("(display-mode: standalone)").matches;
  if (isInstalledApp) return "unavailable";
  const { browser, os } = parse(navigator.userAgent);
  const isIPadPosingAsMac = navigator.maxTouchPoints > 1;
  switch (`${browser.name} on ${os.name}`) {
    case "Safari on iOS":
      return "ios-safari";
    case "Safari on macOS":
      return isIPadPosingAsMac ? "ios-safari" : "mac-safari";
    case "Chrome on Android":
      return "android-chrome";
    default:
      return "unavailable";
  }
};

/** Call it within a few seconds of a click, or the browser refuses. */
export const installWebApp = async (manifest: string) => {
  try {
    await navigator.install?.({ manifest });
  } catch (error) {
    const wasDeclined = error instanceof DOMException && error.name === "AbortError";
    if (!wasDeclined) throw error;
  }
};
