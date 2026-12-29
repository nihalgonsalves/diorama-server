import { useIsHydrated } from "../shared/use-is-hydrated.ts";

/** UTC in the server's HTML and while that hydrates. */
export const useTimeZone = () => (useIsHydrated() ? Temporal.Now.timeZoneId() : "UTC");
