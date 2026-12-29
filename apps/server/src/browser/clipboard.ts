import { notify } from "./toasts.tsx";

export const writeAppLink = async (path: string) =>
  navigator.clipboard.writeText(new URL(path, window.location.origin).href);

export const copyAppLink = (path: string) => {
  writeAppLink(path)
    .then(() => {
      notify("Link copied");
    })
    .catch((error: unknown) => {
      console.error(error);
      notify("Couldn't copy the link", { type: "error" });
    });
};
