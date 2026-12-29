import { createORPCClient, onError, ORPCError } from "@orpc/client";
import type { ContractRouterClient } from "@orpc/contract";
import { ResponseValidationPlugin } from "@orpc/contract/plugins";
import { OpenAPILink } from "@orpc/openapi-client/fetch";
import { createTanstackQueryUtils, type RouterUtils } from "@orpc/tanstack-query";

import { apiContract, apiPrefix, type viewContract } from "../shared/api.ts";
import { signInPath } from "../shared/shell.ts";

export const apiClient: ContractRouterClient<typeof apiContract> = createORPCClient(
  new OpenAPILink(apiContract, {
    url: () => new URL(apiPrefix, window.location.origin),
    plugins: [new ResponseValidationPlugin(apiContract)],
    interceptors: [
      onError((error) => {
        if (error instanceof ORPCError && error.code === "UNAUTHORIZED") {
          window.location.assign(
            signInPath(
              `${window.location.pathname}${window.location.search}${window.location.hash}`,
            ),
          );
        }
      }),
    ],
  }),
);

export const orpc = createTanstackQueryUtils(apiClient);

export type ViewApi = RouterUtils<ContractRouterClient<typeof viewContract>>;
