import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";

const logError = (error: Error) => {
  console.error(error);
};

export const createQueryClient = () =>
  new QueryClient({
    queryCache: new QueryCache({ onError: logError }),
    mutationCache: new MutationCache({ onError: logError }),
  });
