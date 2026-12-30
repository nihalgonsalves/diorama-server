import styles from "./access-notice.css?inline";

/**
 * Pages can draw the same notice, so it only reloads: it must not teach people to enter or follow
 * anything that a page shows them.
 */
const content = `
  <style>${styles}</style>
  <div class="notice" role="alert">
    <p class="title">Reload to keep using this page</p>
    <p class="detail">Your access needs renewing. You may need to sign in again.</p>
    <div class="actions">
      <button class="reload">Reload</button>
      <button class="dismiss">Not now</button>
    </div>
  </div>
`;

const createNotice = () => {
  const host = document.createElement("diorama-access");
  host.popover = "manual";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = content;
  root.querySelector(".reload")?.addEventListener("click", () => {
    window.location.reload();
  });
  root.querySelector(".dismiss")?.addEventListener("click", () => {
    host.remove();
  });
  return host;
};

/** An open modal dialog makes everything outside it inert, and hides what's inside once it closes. */
const place = (notice: HTMLElement) => {
  const dialog = [...document.querySelectorAll<HTMLDialogElement>("dialog:modal")].at(-1);
  (dialog ?? document.documentElement).append(notice);
  notice.showPopover();
  dialog?.addEventListener(
    "close",
    () => {
      if (dialog.contains(notice)) place(notice);
    },
    { once: true },
  );
};

let shown: HTMLElement | undefined;

export const showAccessNotice = () => {
  shown ??= createNotice();
  place(shown);
};
