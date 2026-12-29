import { startTransition } from "react";
import {
  unstable_combineElements as combineElements,
  useFetchRsc_UNSTABLE as useFetchRsc,
  useMergeElements_UNSTABLE as useMergeElements,
} from "waku/minimal/client";
import { useRouter } from "waku/router/client";
// TODO: `router.reload()` replaces the page when it fails, and puts back the URL it started at. Use a stable Waku API once one does neither.
import {
  unstable_createRscParams as createRscParams,
  unstable_encodeRoutePath as encodeRoutePath,
  unstable_isSameRscRoute as isSameRscRoute,
  unstable_parseRoute as parseRoute,
  unstable_ROUTE_ID as routeKey,
} from "waku/router/client-core";

let latestRefresh = 0;

const currentRoute = () => parseRoute(new URL(window.location.href));

const refresh = async (
  fetchRsc: ReturnType<typeof useFetchRsc>,
  mergeElements: ReturnType<typeof useMergeElements>,
): Promise<void> => {
  latestRefresh += 1;
  const thisRefresh = latestRefresh;
  const route = currentRoute();
  const elements = await fetchRsc(encodeRoutePath(route.path), createRscParams(route.query));
  if (thisRefresh !== latestRefresh) return;
  if (!isSameRscRoute(route, currentRoute())) {
    await refresh(fetchRsc, mergeElements);
    return;
  }
  // The router would take a route whose query it didn't set itself for a redirect, and drop the hash.
  const withoutRoute = combineElements({}, elements, { filter: (key) => key !== routeKey });
  startTransition(() => {
    mergeElements(withoutRoute).catch(console.error);
  });
};

const isUnreachable = (error: unknown) =>
  error instanceof TypeError ||
  (error instanceof Error && error.cause instanceof Response && error.cause.status >= 500);

export const useRefreshIfReachable = () => {
  const router = useRouter();
  const fetchRsc = useFetchRsc();
  const mergeElements = useMergeElements();
  return async (): Promise<"shown" | "unreachable"> => {
    try {
      await refresh(fetchRsc, mergeElements);
    } catch (error) {
      console.error(error);
      if (isUnreachable(error)) return "unreachable";
      await router.reload();
    }
    return "shown";
  };
};

export const useRefresh = () => {
  const router = useRouter();
  return async () => router.reload().catch(console.error);
};
