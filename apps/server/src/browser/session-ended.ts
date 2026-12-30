import { notify } from "./toasts.tsx";

let ended = false;

/** Stays true until the tab reloads: whoever signs in next may be someone else. */
export const sessionHasEnded = () => ended;

/** The server asks for sign-in if nobody has signed in since. */
export const reloadToSignIn = () => {
  window.location.reload();
};

/** Leaving for sign-in right away would lose what the person hasn't saved. */
export const offerSignIn = () => {
  ended = true;
  notify("Your session has ended.", {
    id: "session-ended",
    type: "info",
    action: { label: "Sign in", onClick: reloadToSignIn },
    staysOpen: true,
  });
};
