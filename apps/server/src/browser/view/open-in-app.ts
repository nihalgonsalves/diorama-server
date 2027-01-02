import { useEffect } from "react";

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- only interfaces merge
  interface Window {
    openai?: { setOpenInAppUrl?: (target: { href: string }) => unknown };
  }
}

const setOpenInAppUrl = async (href: string) => window.openai?.setOpenInAppUrl?.({ href });

export const useChatGptOpenInAppUrl = (href: string | undefined) => {
  useEffect(() => {
    if (href === undefined) return undefined;
    setOpenInAppUrl(href).catch(console.error);
    return () => {
      setOpenInAppUrl(new URL("/", href).href).catch(console.error);
    };
  }, [href]);
};
