import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const checkoutDir = fileURLToPath(new URL("../..", import.meta.url));

const portsFrom = (first: number, dex: number) => ({
  app: first,
  github: first + 1,
  content: first + 2,
  mailpit: first + 3,
  dex,
});

export const localDatabaseId = "00000000-0000-0000-0000-000000000000";

export const stackNames = ["single", "hosted"] as const;
export type StackName = (typeof stackNames)[number];

/** The main checkout's single stack must match the defaults in stacks/single/compose.yaml. */
const projectsOfCheckout = () => {
  const isWorktree = statSync(join(checkoutDir, ".git")).isFile();
  if (!isWorktree) {
    return {
      single: { name: "diorama-e2e", ports: portsFrom(4100, 5656) },
      hosted: { name: "diorama-e2e-hosted", ports: portsFrom(4200, 5657) },
    };
  }
  const id = createHash("sha256").update(checkoutDir).digest("hex").slice(0, 8);
  const first = 40_000 + (Number.parseInt(id, 16) % 450) * 20;
  return {
    single: { name: `diorama-e2e-${id}`, ports: portsFrom(first, first + 4) },
    hosted: { name: `diorama-e2e-${id}-hosted`, ports: portsFrom(first + 10, first + 14) },
  };
};

export const projects = projectsOfCheckout();

export const composeEnvironment = (stack: StackName) => {
  const { name, ports } = projects[stack];
  return {
    ...process.env,
    E2E_NAME: name,
    E2E_APP_PORT: String(ports.app),
    E2E_CONTENT_PORT: String(ports.content),
    E2E_DEX_PORT: String(ports.dex),
    E2E_GITHUB_PORT: String(ports.github),
    E2E_MAILPIT_PORT: String(ports.mailpit),
    E2E_WORKERS_PORT: String(ports.app + 6),
  };
};
