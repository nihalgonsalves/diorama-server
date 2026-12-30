import { cva } from "#styled-system/css";

const still = { transitionDuration: "[0s]", transitionDelay: "[0s]" } as const;

export const turning = {
  transitionProperty: "[transform]",
  transitionDuration: "[1.1s]",
  transitionTimingFunction: "[cubic-bezier(0.6, 0, 0.2, 1)]",
  _motionReduce: { transitionDuration: "[0s]" },
} as const;

export const loweringTime = Temporal.Duration.from({ milliseconds: 200 });

export const raising = cva({
  base: { transitionProperty: "[transform]", _motionReduce: still },
  variants: {
    isRaised: {
      true: { transitionDuration: "[0.4s]", transitionDelay: "[0.7s]" },
      false: { transitionDuration: "[0.2s]", transitionDelay: "[0s]" },
    },
  },
});

/**
 * Browsers flatten a 3D element while its opacity changes, and also while a change is only delayed.
 * So the class has to change after `loweringTime`, once the raised pieces lie down.
 */
export const fading = cva({
  base: { transitionProperty: "[opacity, visibility]", _motionReduce: still },
  variants: {
    isShown: {
      true: {
        opacity: "1",
        transitionDuration: "[0.4s, 0s]",
        transitionDelay: "[0.1s, 0.1s]",
      },
      false: {
        opacity: "0",
        visibility: "hidden",
        transitionDuration: "[0.3s, 0s]",
        transitionDelay: "[0s, 0.3s]",
      },
    },
  },
});

/** For flat things that belong to an open page: in as the turn ends, out as the next one starts. */
export const settling = cva({
  base: { transitionProperty: "[opacity, visibility]", _motionReduce: still },
  variants: {
    isShown: {
      true: {
        opacity: "1",
        // Its page's own change would start this delay again if it were inherited.
        visibility: "visible",
        transitionDuration: "[0.4s, 0s]",
        transitionDelay: "[0.8s, 0.8s]",
      },
      false: {
        opacity: "0",
        visibility: "hidden",
        transitionDuration: "[0.25s, 0s]",
        transitionDelay: "[0s, 0.25s]",
      },
    },
  },
});

/** Shadows would slide across the scene if they showed before it came to rest. */
export const shading = cva({
  base: { transitionProperty: "[opacity]", _motionReduce: still },
  variants: {
    isLit: {
      true: { opacity: "1", transitionDuration: "[0.4s]", transitionDelay: "[1.1s]" },
      false: { opacity: "0", transitionDuration: "[0.2s]", transitionDelay: "[0s]" },
    },
  },
});
