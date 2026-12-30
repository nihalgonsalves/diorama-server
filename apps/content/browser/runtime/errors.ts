import { pageErrorLimits, pageErrorMethod } from "@diorama-server/protocol/runtime";

/** Browsers' own, for a layout that settles a frame later: nothing is broken. */
const resizeObserverLoop = "ResizeObserver loop";

/** Without the query, which can hold what a person entered. */
const withoutQuery = (url: string) => {
  const parsed = URL.parse(url);
  if (!parsed) return url;
  if (!/^https?:$/.test(parsed.protocol)) return parsed.protocol;
  return parsed.origin === window.location.origin
    ? parsed.pathname
    : `${parsed.origin}${parsed.pathname}`;
};

const describeRejection = (reason: unknown) => {
  if (reason instanceof Error) return `${reason.name}: ${reason.message}`;
  return typeof reason === "string" ? reason : "not an Error";
};

export const reportErrors = ({ post, page }: { post: (message: object) => void; page: string }) => {
  const send = (message: string) => {
    post({ method: pageErrorMethod, params: { page, message } });
  };
  const reported = new Set<string>();
  const report = (description: string) => {
    const message = description.slice(0, pageErrorLimits.maxLength);
    if (reported.has(message) || reported.size >= pageErrorLimits.maxErrors) return;
    reported.add(message);
    send(message);
  };
  // The parent forgot this page's errors when it was left for the back/forward cache.
  window.addEventListener("pageshow", ({ persisted }) => {
    if (persisted) for (const message of reported) send(message);
  });
  window.addEventListener("error", (event) => {
    if (!(event instanceof ErrorEvent)) return;
    const { message, filename, lineno, colno } = event;
    if (message.startsWith(resizeObserverLoop)) return;
    report(filename === "" ? message : `${message} (${withoutQuery(filename)}:${lineno}:${colno})`);
  });
  window.addEventListener("unhandledrejection", ({ reason }) => {
    report(`Unhandled rejection: ${describeRejection(reason)}`);
  });
  // One font family can be a dozen files, which would leave no room for other errors.
  const blocked = new Set<string>();
  document.addEventListener(
    "securitypolicyviolation",
    ({ effectiveDirective, blockedURI, disposition }) => {
      if (disposition !== "enforce") return;
      const source = `${effectiveDirective} ${URL.parse(blockedURI)?.origin ?? blockedURI}`;
      if (blocked.has(source)) return;
      blocked.add(source);
      report(`Blocked by the page's ${effectiveDirective} policy: ${withoutQuery(blockedURI)}`);
    },
  );
};
