import { useEffect, useState } from "react";

const undisturbedTime = Temporal.Duration.from({ seconds: 1 });

/** A window that closes, or a control that appears, just before a click can get that click. */
export const useStolenClickGuard = () => {
  const [state, setState] = useState<"waiting" | "ready">("waiting");

  useEffect(() => {
    const listeners = new AbortController();
    const { signal } = listeners;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reset = () => {
      clearTimeout(timer);
      timer = undefined;
      setState("waiting");
    };
    const startWaiting = () => {
      reset();
      timer = setTimeout(() => {
        timer = undefined;
        setState("ready");
      }, undisturbedTime.total("milliseconds"));
    };
    const restartIfWaiting = () => {
      if (timer !== undefined) startWaiting();
    };
    const startWaitingIfFocused = () => {
      if (document.hasFocus()) startWaiting();
    };
    startWaitingIfFocused();
    // Going back can restore the page as it was left, with the controls still ready.
    window.addEventListener("pagehide", reset, { signal });
    window.addEventListener(
      "pageshow",
      ({ persisted }) => {
        if (persisted) startWaitingIfFocused();
      },
      { signal },
    );
    window.addEventListener("pointerdown", restartIfWaiting, { signal });
    window.addEventListener("keydown", restartIfWaiting, { signal });
    window.addEventListener("focus", startWaiting, { signal });
    window.addEventListener("blur", reset, { signal });
    document.addEventListener("fullscreenchange", startWaitingIfFocused, { signal });
    return () => {
      listeners.abort();
      clearTimeout(timer);
    };
  }, []);

  return state;
};
