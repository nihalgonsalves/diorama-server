import { useSyncExternalStore } from "react";

const subscribeToNothing = () => () => undefined;

/** Clicks before hydration are lost, so buttons that need scripts stay disabled until it. */
export const useIsHydrated = () =>
  useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
