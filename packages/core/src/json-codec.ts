import { z } from "zod";

export const jsonCodec = <T extends z.core.$ZodType>(
  schema: T,
  { parserMessage }: { parserMessage: "shown" | "hidden" } = { parserMessage: "shown" },
) =>
  z.codec(z.string(), schema, {
    decode: (json, ctx) => {
      try {
        // oxlint-disable-next-line typescript/no-unsafe-return -- the schema checks it next
        return JSON.parse(json);
      } catch (error) {
        ctx.issues.push({
          code: "invalid_format",
          format: "json",
          input: json,
          message:
            parserMessage === "shown" && error instanceof Error ? error.message : "Invalid JSON",
        });
        return z.NEVER;
      }
    },
    encode: (value) => JSON.stringify(value),
  });
