import { z } from "zod";

export const signedInBrowserSchema = z.object({
  id: z.string(),
  label: z.string().optional(),
  is_current: z.boolean(),
  signed_in_at: z.string(),
});

export type SignedInBrowser = z.infer<typeof signedInBrowserSchema>;
