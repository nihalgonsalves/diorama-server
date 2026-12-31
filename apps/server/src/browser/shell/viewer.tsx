import { roleAllows } from "@diorama-server/core/auth/diorama-actions";
import { viewerPath } from "@diorama-server/core/orgs/org-paths";
import type { TypeId } from "@diorama-server/core/type-ids";
import { pageFrameAllow } from "@diorama-server/protocol/frame";
import { ORPCError } from "@orpc/client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "waku/router/client";

import { css, cx } from "#styled-system/css";

import type { VersionEntry } from "../../shared/diorama-tools.ts";
import { documentTitle } from "../../shared/document-title.ts";
import { statusStyle } from "../../shared/status.ts";
import { AccessEndedNotice, type HeldReload } from "../access-ended-notice.tsx";
import { apiClient, isUnauthorized } from "../api-client.ts";
import { CommentComposer } from "../comments/composer.tsx";
import { ListPopover } from "../comments/list-popover.tsx";
import { CommentMarkers, commentsStageStyle } from "../comments/markers.tsx";
import { PickingHint } from "../comments/picking-hint.tsx";
import { ThreadPopover } from "../comments/thread-popover.tsx";
import { connectPage, type HostAccess } from "../connect-page.ts";
import { fadeInStyle } from "../fade-in.ts";
import { createPageShowTimeout } from "../framing.ts";
import { NewerVersionNotice, useNewerVersion } from "../newer-version.tsx";
import { directChannel } from "../page-channel.ts";
import { keptPathOf } from "../page-state.ts";
import type { RuntimeHost } from "../runtime-host.ts";
import { offerSignIn, reloadToSignIn, sessionHasEnded } from "../session-ended.ts";
import { notify } from "../toasts.tsx";
import { useRefreshIfReachable } from "../use-refresh.ts";

import { showingHistoryAtom, shownPageAtom, statusAtom, titleAtom } from "./create-viewer.ts";
import {
  onHashRequested,
  setLinkedDialog,
  showPageHash,
  shownPageHash,
  showPathInUrl,
  takeStartHash,
  useLinkedDialog,
} from "./shell-url.ts";
import { VersionHistoryDialog } from "./version-history-dialog.tsx";
import { useViewer, useViewerValue, useWatchedDiorama } from "./viewer-context.ts";

const styles = {
  stage: css({ flex: "1", minHeight: "0" }),
  frame: css({
    display: "block",
    width: "full",
    height: "full",
    border: "none",
    // Its first documents have no colour scheme, so dark themes would paint them light.
    "&:not([data-revealed])": { visibility: "hidden" },
  }),
};

const noAccess = "This doesn't exist, or you don't have access to it.";

const notLoaded = "This page couldn't be loaded.";

const checkHostAccess = async (dioramaId: TypeId<"dio">): Promise<HostAccess> => {
  if (sessionHasEnded()) {
    offerSignIn();
    return "session-ended";
  }
  try {
    await apiClient.dioramas.versions({ diorama_id: dioramaId });
    return "live";
  } catch (error) {
    return isUnauthorized(error) ? "session-ended" : "unknown";
  }
};

export const Viewer = () => {
  const { viewer, config } = useViewer();
  const { store, comments, startPath, setFraming } = viewer;
  const { role, shownVersion, lostAccess, sessionEnded } = useWatchedDiorama();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const title = useViewerValue(titleAtom);
  const status = useViewerValue(statusAtom);
  const shownPage = useViewerValue(shownPageAtom);
  const showingHistory = useViewerValue(showingHistoryAtom);
  const [frameRevealed, setFrameRevealed] = useState(false);
  const [heldReload, setHeldReload] = useState<HeldReload>();
  const router = useRouter();
  const runtimeRef = useRef<RuntimeHost>(undefined);
  const pagePath = shownPage === undefined ? startPath : keptPathOf(shownPage);
  const shownStatus = lostAccess ? noAccess : status;
  const [latest] = shownVersion.versions;
  const linkedDialog = useLinkedDialog();
  const mayOpenDialog =
    linkedDialog === "move"
      ? config.hasSpaces && roleAllows(role, "move")
      : roleAllows(role, "share");
  useEffect(() => {
    if (linkedDialog === undefined || mayOpenDialog) return;
    notify(
      linkedDialog === "move"
        ? "You can’t move this."
        : role === "manager"
          ? "A space owns this, so you can’t share it."
          : "Only the owner can share this.",
      { type: "error" },
    );
    setLinkedDialog(undefined);
  }, [linkedDialog, mayOpenDialog, role]);
  useEffect(() => {
    if (sessionEnded) offerSignIn();
  }, [sessionEnded]);
  const follows = config.versionId === undefined;
  const hideHistory = () => {
    store.set(showingHistoryAtom, false);
  };
  const refresh = useRefreshIfReachable();
  const loadLatest = async (path: string | undefined, hash = "") => {
    const to = viewerPath(config.orgSlug, config.dioramaId, undefined, path);
    // The router may keep what it has for the URL it's on.
    if (to === `${window.location.pathname}${window.location.search}`) {
      return refresh();
    }
    await (follows ? router.replace(`${to}${hash}`) : router.push(`${to}${hash}`));
    return "shown";
  };
  const sayIfUnreachable = (loading: ReturnType<typeof loadLatest>) => {
    loading
      .then((outcome) => {
        if (outcome === "unreachable") {
          notify("The new version couldn't be loaded. Try again.", { type: "error" });
        }
      })
      .catch(console.error);
  };
  const showLatest = (path: string | undefined, hash?: string) => {
    sayIfUnreachable(loadLatest(path, hash));
  };
  const leaveForLatest = async () => {
    if ((await runtimeRef.current?.canLeave()) ?? true) showLatest(pagePath, shownPageHash());
  };
  const newer = useNewerVersion({
    newest: config.versions[0],
    latest,
    follows,
    paused: showingHistory,
    // The new version would close a dialog while someone uses it.
    runtime: () => (linkedDialog ? { canLeave: async () => false } : runtimeRef.current),
    show: async () => loadLatest(pagePath, shownPageHash()),
  });
  const openVersion = (version: VersionEntry) => {
    const isLatest = latest === undefined || version.number >= latest.number;
    if (version.id !== config.shownVersionId) {
      if (isLatest) showLatest(undefined);
      else {
        router.push(viewerPath(config.orgSlug, config.dioramaId, version.id)).catch(console.error);
      }
      // Closing the history would move a following shell to the latest version instead.
      return;
    }
    hideHistory();
    if (isLatest && !follows) showLatest(pagePath, shownPageHash());
  };

  const { orgSlug, dioramaId, versionId, shownVersionId, contentOrigin, beginPath } = config;
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    const shown = new AbortController();
    const { signal } = shown;
    const showTimeout = createPageShowTimeout(signal);
    showTimeout.start(() => {
      store.set(statusAtom, (shownNow) => shownNow ?? notLoaded);
    });
    const revealFrame = () => {
      showTimeout.cancel();
      // A slow page may still show after the timeout's message.
      store.set(statusAtom, (shownNow) => (shownNow === notLoaded ? undefined : shownNow));
      setFrameRevealed(true);
    };

    const { runtime, framing } = connectPage({
      channel: directChannel(frame, contentOrigin),
      beginUrl: new URL(beginPath, contentOrigin).href,
      signal,
      comments,
      handlers: {
        pageChanged: (page) => {
          if (page.status === "between") return;
          setHeldReload(undefined);
          store.set(shownPageAtom, page);
          showPathInUrl(viewerPath(orgSlug, dioramaId, versionId, keptPathOf(page)));
          if (page.status === "ready") revealFrame();
        },
        hashChanged: showPageHash,
        openLink: async (url) => {
          window.open(url, "_blank", "noopener,noreferrer");
          return "opened";
        },
        pageDownloads: true,
      },
      mint: async (bindingHash, path) => {
        const begun = await apiClient.shell
          .bootstrap({
            diorama_id: dioramaId,
            binding_hash: bindingHash,
            version_id: shownVersionId,
            path,
          })
          .catch((error: unknown) => {
            if (!(error instanceof ORPCError)) throw error;
            // The frame shows no page while it signs in, so leaving loses no work.
            if (isUnauthorized(error)) reloadToSignIn();
            else store.set(statusAtom, noAccess);
            return undefined;
          });
        if (!begun) return undefined;
        store.set(titleAtom, begun.title);
        return begun.url;
      },
      // For pages whose runtime never says it's ready.
      onSignedInLoad: revealFrame,
      onCookiesRefused: () => {
        store.set(
          statusAtom,
          "This page couldn't be signed in. Allow cookies for this site, or update the browser.",
        );
      },
      onMintFailed: () => {
        store.set(statusAtom, notLoaded);
      },
      checkHostAccess: async () => checkHostAccess(dioramaId),
      onReloadHeld: (reload) => {
        setHeldReload({ reload });
      },
    });
    runtimeRef.current = runtime;
    signal.addEventListener("abort", () => {
      if (runtimeRef.current === runtime) runtimeRef.current = undefined;
    });
    onHashRequested(runtime.goToHash, signal);
    setFraming(framing);
    framing.start(startPath, takeStartHash());
    return () => {
      shown.abort();
    };
  }, [
    orgSlug,
    dioramaId,
    versionId,
    shownVersionId,
    contentOrigin,
    beginPath,
    startPath,
    comments,
    store,
    setFraming,
  ]);

  return (
    <>
      <title>{documentTitle(title, config.appName)}</title>
      <NewerVersionNotice
        version={newer.offered}
        onShow={() => {
          sayIfUnreachable(newer.showOffered());
        }}
      />
      <AccessEndedNotice
        held={lostAccess ? undefined : heldReload}
        onDismiss={() => {
          setHeldReload(undefined);
        }}
      />
      <p className={statusStyle} hidden={shownStatus === undefined}>
        {shownStatus}
      </p>
      <main className={cx(commentsStageStyle, styles.stage)} hidden={shownStatus !== undefined}>
        {/* oxlint-disable-next-line react/iframe-missing-sandbox -- its host serves pages under a CSP sandbox */}
        <iframe
          id="page"
          ref={frameRef}
          title="Diorama"
          allow={pageFrameAllow(config.contentOrigin)}
          className={cx(styles.frame, frameRevealed && fadeInStyle)}
          data-revealed={frameRevealed ? "" : undefined}
        />
        <CommentMarkers />
        <PickingHint />
      </main>
      <CommentComposer />
      <ThreadPopover />
      <ListPopover />
      {showingHistory && latest && !lostAccess && (
        <VersionHistoryDialog
          dioramaId={config.dioramaId}
          latest={latest}
          mayRestore={roleAllows(role, "publish")}
          shownId={config.shownVersionId}
          onOpenVersion={openVersion}
          onRestored={() => {
            hideHistory();
            if (!follows) leaveForLatest().catch(console.error);
          }}
          onClose={hideHistory}
        />
      )}
    </>
  );
};
