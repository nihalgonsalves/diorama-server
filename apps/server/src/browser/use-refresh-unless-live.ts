import { useQueryClient } from "@tanstack/react-query";

import { orpc } from "./api-client.ts";
import { useRefresh } from "./use-refresh.ts";

/** For the page the person is on by the time it's called. Live lists show changes themselves. */
export const useRefreshUnlessLive = () => {
  const queryClient = useQueryClient();
  const refresh = useRefresh();
  return () => {
    const liveLists = queryClient
      .getQueryCache()
      .findAll({ queryKey: orpc.library.key(), type: "active" });
    if (liveLists.length === 0) void refresh();
  };
};
