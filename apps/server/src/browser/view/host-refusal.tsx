import { atom, useAtomValue } from "jotai";
import { X } from "lucide-react";
import { useCallback, useEffect } from "react";

import { css, cx } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import { iconStyle } from "../../shared/icon.ts";
import { noticeStyle } from "../../shared/notice.ts";
import { CopyAddress } from "../copy-address.tsx";

import { app, openHostLink } from "./app.ts";
import { displayModeAtom, viewStore } from "./state.ts";

type LinkPurpose = "page" | "download";

type Refusal = { type: "link"; url: string; purpose: LinkPurpose } | { type: "display-mode" };

const refusalAtom = atom<Refusal>();

let latestRequest: symbol | undefined;

/** Also keeps a request still waiting for the host from showing its refusal. */
const clearRefusal = () => {
  latestRequest = undefined;
  viewStore.set(refusalAtom, undefined);
};

const askHost = (refusal: Refusal, ask: () => Promise<"done" | "refused">) => {
  clearRefusal();
  const request = Symbol("request");
  latestRequest = request;
  const showRefusal = () => {
    if (latestRequest === request) viewStore.set(refusalAtom, refusal);
  };
  ask()
    .then((outcome) => {
      if (outcome === "refused") showRefusal();
    })
    .catch((error: unknown) => {
      console.error(error);
      showRefusal();
    });
};

export const openThroughHost = (url: string, purpose: LinkPurpose = "page") => {
  askHost({ type: "link", url, purpose }, async () =>
    (await openHostLink(url)) === "opened" ? "done" : "refused",
  );
};

export const changeDisplayMode = (next: "inline" | "fullscreen") => {
  askHost({ type: "display-mode" }, async () => {
    const before = viewStore.get(displayModeAtom);
    const { mode } = await app.requestDisplayMode({ mode: next });
    viewStore.set(displayModeAtom, mode);
    return mode === before ? "refused" : "done";
  });
};

const messageOf = (refusal: Refusal) => {
  if (refusal.type === "display-mode") return "This chat didn't change the size of the view.";
  return refusal.purpose === "download"
    ? "This chat didn't open the link. Open it in your browser to start the download:"
    : "This chat didn't open the link. Open it in your browser:";
};

const styles = {
  notice: cx(noticeStyle, css({ alignItems: "flex-start" })),
  content: css({ flex: "1", minWidth: "0" }),
  message: css({ marginBlock: "1" }),
};

export const HostRefusalNotice = ({ onResize }: { onResize?: (height: number) => void }) => {
  const refusal = useAtomValue(refusalAtom);
  useEffect(() => clearRefusal, []);
  const observeSize = useCallback(
    (element: HTMLDivElement) => {
      if (!onResize) return undefined;
      const observer = new ResizeObserver(() => {
        onResize(element.offsetHeight);
      });
      observer.observe(element);
      return () => {
        observer.disconnect();
      };
    },
    [onResize],
  );
  return (
    <div ref={observeSize}>
      {refusal && (
        <div className={styles.notice}>
          <div className={styles.content}>
            <p role="alert" className={styles.message}>
              {messageOf(refusal)}
            </p>
            {refusal.type === "link" && <CopyAddress key={refusal.url} address={refusal.url} />}
          </div>
          <button
            type="button"
            className={button({ size: "icon", variant: "ghost" })}
            aria-label="Dismiss"
            onClick={clearRefusal}
          >
            <X className={iconStyle} />
          </button>
        </div>
      )}
    </div>
  );
};
