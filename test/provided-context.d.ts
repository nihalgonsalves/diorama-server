/// <reference types="vitest" />

export {};

declare module "vitest" {
  export interface ProvidedContext {
    oidcIssuer: string;
    persistentOidcIssuer: string;
    egressProxy: string;
    postgresUrl: string;
    postgresTemplateDatabase: string;
    s3Endpoint: string;
    storage: "postgres" | "sqlite" | "durable-object";
  }
}
