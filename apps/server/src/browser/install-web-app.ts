declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- only interfaces merge
  interface Navigator {
    /** Chromium 158 and later: https://wicg.github.io/install-element/ */
    install?: (options: { manifest: string }) => Promise<unknown>;
  }
}

export const canInstallWebApps = () => navigator.install !== undefined;

/** Call it within a few seconds of a click, or the browser refuses. */
export const installWebApp = async (manifest: string) => {
  try {
    await navigator.install?.({ manifest });
  } catch (error) {
    const wasDeclined = error instanceof DOMException && error.name === "AbortError";
    if (!wasDeclined) throw error;
  }
};
