"use client";

import {
  createContext,
  type Dispatch,
  type ReactNode,
  use,
  useEffect,
  useMemo,
  useReducer,
  useState,
  useSyncExternalStore,
} from "react";

import { type DemoAction, demoReducer, type DemoState, initialState } from "./demo-state.ts";

const reducedMotion = "(prefers-reduced-motion: reduce)";

const subscribeToReducedMotion = (onChange: () => void) => {
  const media = matchMedia(reducedMotion);
  media.addEventListener("change", onChange);
  return () => {
    media.removeEventListener("change", onChange);
  };
};

const usePrefersReducedMotion = () =>
  useSyncExternalStore(
    subscribeToReducedMotion,
    () => matchMedia(reducedMotion).matches,
    () => false,
  );

type Demo = {
  state: DemoState;
  dispatch: Dispatch<DemoAction>;
  isPlayingStory: boolean;
  prefersReducedMotion: boolean;
  setIsOnScreen: (isOnScreen: boolean) => void;
};

const DemoContext = createContext<Demo | undefined>(undefined);

export const useDemo = () => {
  const demo = use(DemoContext);
  if (!demo) throw new Error("useDemo needs a DemoProvider");
  return demo;
};

export const DemoProvider = ({ children }: { children: ReactNode }) => {
  const [state, dispatch] = useReducer(demoReducer, initialState);
  const [isOnScreen, setIsOnScreen] = useState(false);
  const prefersReducedMotion = usePrefersReducedMotion();

  const { playback, steps } = state;
  const [nextStep] = steps;
  const isPlayingStory =
    nextStep !== undefined &&
    (playback === "playing" || (playback === "automatic" && !prefersReducedMotion));
  const isRunning = playback === "replying" || (isPlayingStory && isOnScreen);

  useEffect(() => {
    if (!isRunning || !nextStep) return undefined;
    const timer = setTimeout(() => {
      dispatch({ type: "next-step" });
    }, nextStep.after);
    return () => {
      clearTimeout(timer);
    };
  }, [isRunning, nextStep]);

  const demo = useMemo(
    () => ({ state, dispatch, isPlayingStory, prefersReducedMotion, setIsOnScreen }),
    [state, isPlayingStory, prefersReducedMotion],
  );
  return <DemoContext value={demo}>{children}</DemoContext>;
};
