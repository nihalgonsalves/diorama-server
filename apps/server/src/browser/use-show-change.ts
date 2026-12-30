import { useQueryClient } from "@tanstack/react-query";

import { orpc } from "./api-client.ts";
import { useRefresh } from "./use-refresh.ts";

/** Shows a change to a diorama on whichever page the person is on by now. */
export const useShowChange = () => {
  const queryClient = useQueryClient();
  const refresh = useRefresh();
  return () => {
    const shownLists = { queryKey: orpc.library.key(), type: "active" } as const;
    if (queryClient.getQueryCache().findAll(shownLists).length > 0) {
      void queryClient.invalidateQueries(shownLists);
    } else {
      void refresh();
    }
  };
};
