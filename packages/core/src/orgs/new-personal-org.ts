export const newPersonalOrg = () => ({
  slug: crypto.getRandomValues(new Uint8Array(10)).toHex(),
  name: "Personal",
  kind: "personal" as const,
});
