import { z } from "zod";

export const smtpEnvSchema = z
  .object({
    NODE_ENV: z.string().optional(),
    SMTP_HOST: z.string().min(1).describe("Mail server hostname."),
    SMTP_PORT: z.coerce
      .number()
      .int()
      .min(1)
      .max(65_535)
      .default(465)
      .describe("Mail server port."),
    SMTP_SECURE: z
      .stringbool()
      .default(true)
      .describe("TLS from connection start. False requires STARTTLS in production."),
    SMTP_USER: z
      .string()
      .min(1)
      .optional()
      .describe("SMTP username. Set together with `SMTP_PASSWORD`."),
    SMTP_PASSWORD: z.string().min(1).optional().describe("SMTP password."),
  })
  .refine((env) => (env.SMTP_USER === undefined) === (env.SMTP_PASSWORD === undefined), {
    error: "Set both SMTP_USER and SMTP_PASSWORD, or neither",
    path: ["SMTP_USER"],
  })
  .transform(({ NODE_ENV, SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASSWORD }) => ({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_SECURE,
    requireTLS: !SMTP_SECURE && NODE_ENV !== "development" && NODE_ENV !== "test",
    ...(SMTP_USER !== undefined &&
      SMTP_PASSWORD !== undefined && { auth: { user: SMTP_USER, pass: SMTP_PASSWORD } }),
  }));

export type SmtpConfig = z.output<typeof smtpEnvSchema>;
