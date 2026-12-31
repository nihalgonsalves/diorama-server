import { createORPCClient, onError, ORPCError } from "@orpc/client";
import type { ContractRouterClient } from "@orpc/contract";
import { ResponseValidationPlugin } from "@orpc/contract/plugins";
import { OpenAPILink } from "@orpc/openapi-client/fetch";
import { createTanstackQueryUtils, type RouterUtils } from "@orpc/tanstack-query";

import { apiContract, apiPrefix, type viewContract } from "../shared/api.ts";

import { hasErrorCode } from "./refusal-reason.ts";
import { offerSignIn } from "./session-ended.ts";

export const isNotFound = (error: unknown) => hasErrorCode(error, "NOT_FOUND");

export const isUnauthorized = (error: unknown) =>
  error instanceof ORPCError && error.code === "UNAUTHORIZED";

export const apiClient: ContractRouterClient<typeof apiContract> = createORPCClient(
  new OpenAPILink(apiContract, {
    url: () => new URL(apiPrefix, window.location.origin),
    // Otherwise Firefox holds a stream back while another tab has the same one open.
    fetch: async (request, init) => fetch(request, { ...init, cache: "no-store" }),
    plugins: [new ResponseValidationPlugin(apiContract)],
    interceptors: [
      onError((error) => {
        if (isUnauthorized(error)) offerSignIn();
      }),
    ],
  }),
);

export const orpc = createTanstackQueryUtils(apiClient);

export type ViewApi = RouterUtils<ContractRouterClient<typeof viewContract>>;
