"use client";

import { roleAllows } from "@diorama-server/core/auth/diorama-actions";
import { orgPath, viewerPath } from "@diorama-server/core/orgs/org-paths";
import { pageFrameAllow } from "@diorama-server/protocol/frame";
import { ORPCError } from "@orpc/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link2 } from "lucide-react";
import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useRouter } from "waku/router/client";

import { css, cx } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import { Breadcrumb } from "../../shared/breadcrumb.tsx";
import type { VersionEntry } from "../../shared/diorama-tools.ts";
import { documentTitle } from "../../shared/document-title.ts";
import { iconStyle } from "../../shared/icon.ts";
import type { ShellConfig } from "../../shared/shell.ts";
import { statusStyle } from "../../shared/status.ts";
import { Tooltip } from "../../shared/tooltip.tsx";
import { TopBar } from "../../shared/top-bar.tsx";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { apiClient, orpc } from "../api-client.ts";
import { AppIcon } from "../app-icon.tsx";
import { copyAppLink } from "../clipboard.ts";
import { CommentsBar } from "../comments/bar.tsx";
import { CommentsContext } from "../comments/comments-context.ts";
import { createComments } from "../comments/comments.ts";
import { CommentComposer } from "../comments/composer.tsx";
import { ListPopover } from "../comments/list-popover.tsx";
import { CommentMarkers, commentsStageStyle } from "../comments/markers.tsx";
import { PickingHint } from "../comments/picking-hint.tsx";
import { ThreadPopover } from "../comments/thread-popover.tsx";
import { connectPage } from "../connect-page.ts";
import { AppDioramaMenu, type Toggled } from "../diorama-menu/app-diorama-menu.tsx";
import { fadeInStyle } from "../fade-in.ts";
import { createPageShowTimeout, type PageFraming } from "../framing.ts";
import { NewerVersionNotice, useNewerVersion } from "../newer-version.tsx";
import { directChannel } from "../page-channel.ts";
import { keptPathOf, type PageState, subpageOf } from "../page-state.ts";
import type { RuntimeHost } from "../runtime-host.ts";
import { notify } from "../toasts.tsx";
import { useRefreshIfReachable } from "../use-refresh.ts";
import { isBehindLatest, linkedVersionId } from "../versions.ts";

import {
  onHashRequested,
  setShareLink,
  showPageHash,
  shownPageHash,
  showPathInUrl,
  takeStartHash,
  useShareLink,
} from "./shell-url.ts";
import { VersionHistoryDialog } from "./version-history-dialog.tsx";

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

const copyLinkLabel = "Copy link";

const noAccess = "This doesn't exist, or you don't have access to it.";

const notLoaded = "This page couldn't be loaded.";

const versionsRetryDelayMs = 5_000;

const CopyLink = ({ path }: { path: string }) => {
  const isHydrated = useIsHydrated();
  return (
    <Tooltip label={copyLinkLabel}>
      <button
        type="button"
        className={button({ size: "icon", variant: "ghost" })}
        aria-label={copyLinkLabel}
        disabled={!isHydrated}
        onClick={() => {
          copyAppLink(path);
        }}
      >
        <Link2 className={iconStyle} />
      </button>
    </Tooltip>
  );
};

export const HomeCrumbs = ({
  appName,
  orgSlug,
  ...crumbs
}: { appName: string; orgSlug: string } & Omit<ComponentProps<typeof Breadcrumb>, "home">) => (
  <Breadcrumb
    {...crumbs}
    home={{
      label: appName,
      render: ({ className, children }) => (
        <Link to={orgPath(orgSlug)} className={className}>
          <AppIcon className={css({ _narrow: { display: "none" } })} />
          {children}
        </Link>
      ),
    }}
  />
);

export const Shell = ({ config, account }: { config: ShellConfig; account: ReactNode }) => {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const queryClient = useQueryClient();
  const [comments] = useState(() =>
    createComments({
      queryClient,
      api: orpc,
      dioramaId: config.dioramaId,
      liveList: async (signal) =>
        apiClient.comments.watch({ diorama_id: config.dioramaId }, { signal }),
      versionId: config.versionId,
      roleUntilListed: config.role,
    }),
  );
  const [status, setStatus] = useState<string>();
  const [title, setTitle] = useState(config.title);
  const [toggled, setToggled] = useState<{ since: ShellConfig; change: Toggled }>();
  const { pinned, archived } = { ...config, ...(toggled?.since === config && toggled.change) };
  const [frameRevealed, setFrameRevealed] = useState(false);
  const router = useRouter();
  const runtimeRef = useRef<RuntimeHost>(undefined);
  const [shownPage, setShownPage] = useState<PageState>();
  const framingRef = useRef<PageFraming>(undefined);
  const [startPath] = useState(config.path);
  const pagePath = shownPage === undefined ? startPath : keptPathOf(shownPage);
  const watchedVersions = useQuery({
    ...orpc.dioramas.watchVersions.experimental_liveOptions({
      input: { diorama_id: config.dioramaId },
    }),
    retry: (_, error) =>
      !(
        error instanceof ORPCError &&
        (error.code === "NOT_FOUND" || error.code === "UNAUTHORIZED")
      ),
    retryDelay: versionsRetryDelayMs,
    // A stream that ends without an error counts as a finished query, which nothing would retry.
    refetchInterval: ({ state }) => (state.status === "error" ? false : versionsRetryDelayMs),
  });
  const role = watchedVersions.data?.role ?? config.role;
  const lostAccess =
    watchedVersions.error instanceof ORPCError && watchedVersions.error.code === "NOT_FOUND";
  const shownStatus = lostAccess ? noAccess : status;
  const versions = watchedVersions.data?.versions ?? config.versions;
  const [latest] = versions;
  const sharing = useShareLink();
  const maySeeSharing = roleAllows(role, "share");
  useEffect(() => {
    if (!sharing || maySeeSharing) return;
    notify("Only the owner can share this.", { type: "error" });
    setShareLink(false);
  }, [sharing, maySeeSharing]);
  const follows = config.versionId === undefined;
  const [showingHistory, setShowingHistory] = useState(false);
  const showHistory = () => {
    setShowingHistory(true);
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
    // The new version would close the share dialog while someone uses it.
    runtime: () => (sharing ? { canLeave: async () => false } : runtimeRef.current),
    show: async () => loadLatest(pagePath, shownPageHash()),
  });
  const shownVersion = { versions, shownId: config.shownVersionId };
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
    setShowingHistory(false);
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
      setStatus((shownNow) => shownNow ?? notLoaded);
    });
    const revealFrame = () => {
      showTimeout.cancel();
      // A slow page may still show after the timeout's message.
      setStatus((shownNow) => (shownNow === notLoaded ? undefined : shownNow));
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
          setShownPage(page);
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
            if (error.code !== "UNAUTHORIZED") setStatus(noAccess);
            return undefined;
          });
        if (!begun) return undefined;
        setTitle(begun.title);
        return begun.url;
      },
      // For pages whose runtime never says it's ready.
      onSignedInLoad: revealFrame,
      onCookiesRefused: () => {
        setStatus(
          "This page couldn't be signed in. Allow cookies for this site, or update the browser.",
        );
      },
      onMintFailed: () => {
        setStatus(notLoaded);
      },
    });
    runtimeRef.current = runtime;
    signal.addEventListener("abort", () => {
      if (runtimeRef.current === runtime) runtimeRef.current = undefined;
    });
    onHashRequested(runtime.goToHash, signal);
    framingRef.current = framing;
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
  ]);

  const linkedPath = viewerPath(config.orgSlug, config.dioramaId, linkedVersionId(shownVersion));

  return (
    <CommentsContext value={comments}>
      <title>{documentTitle(title, config.appName)}</title>
      <TopBar
        start={
          <HomeCrumbs
            appName={config.appName}
            orgSlug={config.homeOrgSlug}
            title={title}
            notLatest={isBehindLatest(shownVersion)}
            showHistory={showHistory}
            archived={archived}
            entryLink={{
              href: linkedPath,
              show: () => {
                framingRef.current?.showEntryPage();
              },
            }}
            subpage={subpageOf(shownPage)}
            loading={shownPage || shownStatus !== undefined ? undefined : { path: startPath }}
            menu={
              lostAccess ? undefined : (
                <AppDioramaMenu
                  orgSlug={config.orgSlug}
                  homeOrgSlug={config.homeOrgSlug}
                  id={config.dioramaId}
                  role={role}
                  owner={config.owner}
                  visibility={config.visibility}
                  sharedWithYou={config.sharedWithYou}
                  versionId={config.shownVersionId}
                  title={title}
                  description={config.description}
                  hasThumbnail={config.hasThumbnail}
                  pinned={pinned}
                  archived={archived}
                  place="shell"
                  onToggled={(change) => {
                    setToggled((earlier) => ({
                      since: config,
                      change: { ...(earlier?.since === config && earlier.change), ...change },
                    }));
                  }}
                  versionChoice={{ ...shownVersion, showHistory }}
                />
              )
            }
          />
        }
        center={lostAccess ? undefined : <CommentsBar />}
        end={
          <>
            <CopyLink path={linkedPath} />
            {account}
          </>
        }
      />
      <NewerVersionNotice
        version={newer.offered}
        onShow={() => {
          sayIfUnreachable(newer.showOffered());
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
            setShowingHistory(false);
            if (!follows) leaveForLatest().catch(console.error);
          }}
          onClose={() => {
            setShowingHistory(false);
          }}
        />
      )}
    </CommentsContext>
  );
};
