type Fetcher = { fetch: (request: Request) => Promise<Response> };

/** Stands in for the routes of both domains. */
export default {
  fetch: async (request: Request, { APP, CONTENT }: { APP: Fetcher; CONTENT: Fetcher }) =>
    (new URL(request.url).hostname.endsWith(".content.localhost") ? CONTENT : APP).fetch(request),
};
