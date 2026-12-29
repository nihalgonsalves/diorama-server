const chunkBytes = 64 * 1024;

/**
 * Disposes `held` once the client has taken all but the last chunk of the response, or is gone.
 * Small chunks make a server wait for a client that doesn't read.
 */
export const holdUntilSent = (
  response: Response,
  held: AsyncDisposable,
  gone: AbortSignal,
): Response => {
  const release = async () => held[Symbol.asyncDispose]();
  if (response.body === null || gone.aborted) {
    void release();
    return response;
  }
  gone.addEventListener("abort", () => void release(), { once: true });
  const reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>> = response.body.getReader();
  let unsent = new Uint8Array();
  const body = new ReadableStream<Uint8Array>(
    {
      pull: async (controller) => {
        try {
          if (unsent.byteLength === 0) {
            const { done, value } = await reader.read();
            if (done) {
              await release();
              controller.close();
              return;
            }
            unsent = value;
          }
          controller.enqueue(unsent.subarray(0, chunkBytes));
          unsent = unsent.subarray(chunkBytes);
        } catch (error) {
          await release();
          throw error;
        }
      },
      cancel: async (reason) => {
        await release();
        await reader.cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
  return new Response(body, response);
};
