import { emailSchema } from "../../shared/sharing.ts";

export const splitEmails = (text: string) => {
  const parts = text
    .replaceAll(/"[^"]*"(?=\s*<)/g, "")
    .replaceAll('"', " ")
    .split(/[,;\n]/)
    .flatMap((part) => {
      const words = part.split(/[\s<>]+/);
      if (!part.includes("<")) return words;
      const addresses = words.filter((word) => word.includes("@"));
      return addresses.length > 0 ? addresses : [part.trim()];
    })
    .filter((part) => part !== "");
  const unique = [...new Map(parts.map((part) => [part.toLowerCase(), part])).values()];
  const { emails = [], malformed = [] } = Object.groupBy(unique, (part) =>
    emailSchema.safeParse(part).success ? "emails" : "malformed",
  );
  return { emails, malformed };
};
