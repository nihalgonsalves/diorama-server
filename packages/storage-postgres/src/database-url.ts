import { hostnameRegex } from "@diorama-server/core/urls";
import { z } from "zod";

export const postgresUrlSchema = z.url({
  protocol: /^postgres(ql)?$/,
  hostname: hostnameRegex,
});
