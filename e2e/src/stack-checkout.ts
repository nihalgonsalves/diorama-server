import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const checkoutDir = fileURLToPath(new URL("../..", import.meta.url));

const portsFrom = (first: number, dex: number) => ({
  app: first,
  content: first + 2,
  dex,
});

/** The main checkout's name and ports must match the defaults in stacks/single/compose.yaml. */
const stackOfCheckout = () => {
  const isWorktree = statSync(join(checkoutDir, ".git")).isFile();
  if (!isWorktree) return { name: "diorama-e2e", ports: portsFrom(4100, 5656) };
  const id = createHash("sha256").update(checkoutDir).digest("hex").slice(0, 8);
  const first = 40_000 + (Number.parseInt(id, 16) % 900) * 10;
  return { name: `diorama-e2e-${id}`, ports: portsFrom(first, first + 4) };
};

const stack = stackOfCheckout();

export const { ports } = stack;

export const composeEnvironment = {
  ...process.env,
  E2E_NAME: stack.name,
  E2E_APP_PORT: String(ports.app),
  E2E_CONTENT_PORT: String(ports.content),
  E2E_DEX_PORT: String(ports.dex),
};
