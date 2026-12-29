import { httpUrlSchema } from "@diorama-server/core/urls";
import { z } from "zod";

export type S3Config = {
  endpoint: URL;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
};

export const s3EnvSchema = z
  .object({
    S3_ENDPOINT: httpUrlSchema().describe("S3-compatible service URL."),
    S3_BUCKET: z.string().min(1).describe("Bucket for published files and drafts."),
    S3_REGION: z.string().min(1).default("us-east-1").describe("Signing region."),
    S3_ACCESS_KEY_ID: z.string().min(1).describe("Access key ID for this server."),
    S3_SECRET_ACCESS_KEY: z.string().min(1).describe("Secret key for this server."),
  })
  .transform((env): S3Config => ({
    endpoint: new URL(env.S3_ENDPOINT),
    bucket: env.S3_BUCKET,
    region: env.S3_REGION,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  }));
