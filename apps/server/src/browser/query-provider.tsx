"use client";

import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";

import { createQueryClient } from "./query-client.ts";

export const QueryProvider = ({
  client: given,
  children,
}: {
  client?: QueryClient;
  children: ReactNode;
}) => {
  const [client] = useState(() => given ?? createQueryClient());
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};
