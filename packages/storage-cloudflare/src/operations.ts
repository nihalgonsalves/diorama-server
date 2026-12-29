import { logger } from "./logger.ts";
import type { Operation } from "./wire.ts";

export type Socket = {
  accept: () => void;
  send: (message: string) => void;
  close: () => void;
  addEventListener: ((type: "message", listener: (event: { data: unknown }) => void) => void) &
    ((type: "close" | "error", listener: () => void) => void);
};

export type Target = {
  fetch: (
    url: string,
    init: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      signal?: AbortSignal;
    },
  ) => Promise<{
    ok: boolean;
    status: number;
    text: () => Promise<string>;
    webSocket: Socket | null;
  }>;
};

/** The host is unused: the binding decides where the request goes. */
const urlOf = (path: string) => `http://storage/${path}`;

export const ask = async <Request, Answer>(
  target: Target,
  { name, request, answer }: Operation<Request, Answer>,
  value: Request,
  signal?: AbortSignal,
): Promise<Answer> => {
  const response = await target.fetch(urlOf(name), {
    method: "POST",
    body: request.encode(value),
    ...(signal && { signal }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Storage answered ${response.status} to ${name}`);
  return answer.decode(text);
};

export const openSocket = async (target: Target, path: string) => {
  const { webSocket, status } = await target.fetch(urlOf(path), {
    headers: { upgrade: "websocket" },
  });
  if (!webSocket) throw new Error(`Storage answered ${status} instead of opening a socket`);
  webSocket.accept();
  return webSocket;
};

export type Answerer = { name: string; answer: (body: string) => Promise<string> };

export const answerer = <Request, Answer>(
  { name, request, answer }: Operation<Request, Answer>,
  run: (value: Request) => Promise<Answer>,
): Answerer => ({ name, answer: async (body) => answer.encode(await run(request.decode(body))) });

/** An error's message can hold query values, so it stays out of the answer and the platform's logs. */
export const answerWith = async (
  answerers: readonly Answerer[],
  name: string,
  request: { text: () => Promise<string> },
) => {
  const named = answerers.find((candidate) => candidate.name === name);
  if (!named) return new Response(null, { status: 404 });
  try {
    return new Response(await named.answer(await request.text()));
  } catch (error) {
    logger.error("Answering a storage request failed", { operation: name, error });
    return new Response(null, { status: 500 });
  }
};
