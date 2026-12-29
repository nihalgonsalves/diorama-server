import { startWorker } from "./test-storage.ts";

export const startFileStoreWorker = async (closing: AsyncDisposableStack) => {
  const miniflare = await startWorker(closing, "file-store-testing-worker.ts", {
    name: "files",
    env: { FILES: { type: "r2", name: "files" } },
  });
  return miniflare.ready;
};
