import { useSyncExternalStore } from "react";

import { linkableHash, proposalIdIn, shareHash } from "../../shared/share-hash.ts";

let pageHash = "";

const subscribe = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
  };
};

const currentPath = () => `${window.location.pathname}${window.location.search}`;

const linkedProposal = () => proposalIdIn(window.location.hash);

const isShareLink = () => window.location.hash === shareHash || linkedProposal() !== undefined;

/**
 * Replaces the URL, never pushes it: the frame's own history entries already make Back and Forward
 * work. The router's state stays as it is.
 */
const replaceUrl = (path: string, hash: string) => {
  if (path === currentPath() && hash === window.location.hash) return;
  try {
    window.history.replaceState(window.history.state, "", `${path}${hash}`);
  } catch (error) {
    // Safari throws once a page replaces its URL too often.
    console.error(error);
  }
};

export const showPathInUrl = (path: string) => {
  replaceUrl(path, isShareLink() ? window.location.hash : pageHash);
};

export const shownPageHash = () => pageHash;

export const showPageHash = (hash: string) => {
  pageHash = linkableHash(hash);
  showPathInUrl(currentPath());
};

export const takeStartHash = () => {
  pageHash = linkableHash(window.location.hash);
  return pageHash;
};

export const onHashRequested = (request: (hash: string) => void, signal: AbortSignal) => {
  window.addEventListener(
    "hashchange",
    () => {
      if (!isShareLink() && window.location.hash !== pageHash) request(window.location.hash);
    },
    { signal },
  );
};

export const setShareLink = (open: boolean) => {
  replaceUrl(currentPath(), open ? shareHash : pageHash);
  // `replaceState` changes the hash without this event.
  window.dispatchEvent(new HashChangeEvent("hashchange"));
};

export const useShareLink = () => useSyncExternalStore(subscribe, isShareLink, () => false);

export const useLinkedProposal = () =>
  useSyncExternalStore(subscribe, linkedProposal, () => undefined);
