import { versionSuffix } from "@diorama-server/core/orgs/org-paths";
import { framedPageSandbox } from "@diorama-server/protocol/frame";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtomValue, useStore } from "jotai";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { css, cx } from "#styled-system/css";

import type { VersionEntry } from "../../shared/diorama-tools.ts";
import { linkableHash } from "../../shared/share-hash.ts";
import { AccessEndedNotice, type HeldReload } from "../access-ended-notice.tsx";
import { CommentsBar } from "../comments/bar.tsx";
import { CommentsContext } from "../comments/comments-context.ts";
import { createComments } from "../comments/comments.ts";
import { CommentComposer } from "../comments/composer.tsx";
import { ListPopover } from "../comments/list-popover.tsx";
import { CommentMarkers, commentsStageStyle } from "../comments/markers.tsx";
import { contextSummary } from "../comments/model-text.ts";
import { PickingHint } from "../comments/picking-hint.tsx";
import { ThreadPopover } from "../comments/thread-popover.tsx";
import { fadeInStyle } from "../fade-in.ts";
import type { PageFraming } from "../framing.ts";
import { NewerVersionNotice, useNewerVersion } from "../newer-version.tsx";
import { keptPathOf, type PageState, subpageOf } from "../page-state.ts";
import { isBehindLatest, linkedVersionId, type VersionSubmenuChoice } from "../versions.ts";

import { sendHostMessage, viewApi, viewTeardown } from "./app.ts";
import { type Notice, NoticeMessage } from "./diorama/notice.tsx";
import { showDiorama } from "./diorama/show-diorama.ts";
import { versionsQuery } from "./diorama/versions-query.ts";
import { fixedHeight, isFixedHeight } from "./host-document.ts";
import { HostRefusalNotice, openThroughHost } from "./host-refusal.tsx";
import {
  forgetPageContext,
  noticeSummary,
  updateCommentContext,
  updateNoticeContext,
  updateVersionContext,
  versionSummary,
} from "./model-context.ts";
import { HiddenBehindPageMessage, PageMessageDialog } from "./page-message-dialog.tsx";
import {
  followsVersions,
  hostCapabilitiesAtom,
  hostContextAtom,
  pageRuntimeAtom,
  screenAtom,
  type ShownDiorama,
} from "./state.ts";
import { ViewTopBar } from "./top-bar.tsx";
import { ViewDioramaMenu } from "./view-diorama-menu.tsx";

const noVersions: VersionEntry[] = [];

const defaultHeight = 480;
/** Pages sized by the viewport would otherwise grow with every report. */
const unboundedMaxHeight = 4_000;
const minFrameHeight = 120;

const styles = {
  stage: css({ [fixedHeight]: { flex: "1", minHeight: "0" } }),
  frame: css({
    display: "block",
    width: "full",
    border: "none",
    [fixedHeight]: { height: "full" },
  }),
};

export const DioramaScreen = ({ diorama }: { diorama: ShownDiorama }) => {
  const {
    id,
    role: initialRole,
    owner,
    inSpace,
    url,
    moveUrl,
    versionId,
    title,
    authorship,
    description,
    pinned,
    archived,
    shownBy,
    path: startPath,
    hash: startHash = "",
  } = diorama;
  const switched = shownBy === "picked";
  const store = useStore();
  const [listed, setListed] = useState<{ number: number; newest: VersionEntry | undefined }>();
  const listedNow = useQuery({ ...versionsQuery(id), enabled: false, staleTime: Infinity });
  const versions = listedNow.data?.versions ?? noVersions;
  const role = listedNow.data?.role ?? initialRole;
  const [shownPage, setShownPage] = useState<PageState>();
  const [pageHash, setPageHash] = useState(startHash);
  const canOpenLinks = useAtomValue(hostCapabilitiesAtom)?.openLinks !== undefined;
  const pagePath = shownPage === undefined ? startPath : keptPathOf(shownPage);
  const framingRef = useRef<PageFraming>(undefined);
  const showVersion = (
    version: VersionEntry,
    by: "moved" | "picked",
    at?: { path: string | undefined; hash: string },
  ) => {
    store.set(screenAtom, {
      kind: "diorama",
      diorama: {
        ...diorama,
        versionId: version.id,
        title: version.title,
        authorship: version,
        shownBy: by,
        path: at?.path,
        hash: at?.hash,
      },
    });
  };
  const newer = useNewerVersion({
    newest: listed?.newest,
    latest: versions[0],
    follows: followsVersions(shownBy),
    runtime: () => store.get(pageRuntimeAtom),
    show: async (version) => {
      const screen = store.get(screenAtom);
      // The screen may have changed while the page was answering.
      if (screen.kind === "diorama" && screen.diorama.versionId === versionId) {
        showVersion(version, "moved", { path: pagePath, hash: pageHash });
      }
      return "shown";
    },
  });
  const versionChoice: VersionSubmenuChoice = {
    versions,
    shownId: versionId,
    onPick: (version) => {
      showVersion(version, "picked");
    },
  };

  const linkedVersion = listed ? linkedVersionId(versionChoice) : switched ? versionId : undefined;
  // Until the list arrives, a version the person picked is linked by its id, latest or not.
  const browserLink = `${url}${versionSuffix(linkedVersion, pagePath)}${linkableHash(pageHash)}`;
  const entryHref = `${url}${versionSuffix(linkedVersion)}`;
  const entryLink = {
    href: entryHref,
    show: () => {
      framingRef.current?.showEntryPage();
    },
    openElsewhere: canOpenLinks
      ? () => {
          openThroughHost(entryHref);
        }
      : undefined,
  };

  useEffect(() => {
    if (!listed) return;
    updateVersionContext(
      versionSummary({
        diorama: { id, title, authorship },
        version: { id: versionId, number: listed.number },
        versions,
        shownBy,
      }),
    ).catch(console.error);
  }, [listed, versions, id, title, authorship, versionId, shownBy]);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const queryClient = useQueryClient();
  const [comments] = useState(() =>
    createComments({
      queryClient,
      api: viewApi,
      dioramaId: id,
      versionId,
      roleUntilListed: initialRole,
      sendToModel: store.get(hostCapabilitiesAtom)?.message
        ? async (text) => sendHostMessage([{ type: "text", text }])
        : undefined,
      onListChanged: (list, openThread) => {
        updateCommentContext(contextSummary(list, openThread)).catch(console.error);
      },
    }),
  );
  const [notice, setNotice] = useState<Notice>();
  const [connected, setConnected] = useState(false);
  const [heldReload, setHeldReload] = useState<HeldReload>();
  /** Until then, the frame shows a blank document in the system's colour scheme, not the host's. */
  const [revealed, setRevealed] = useState(false);
  /** Only to render again: what the page gets depends on it. */
  const [, setRefusalHeight] = useState(0);
  const [pageHeight, setPageHeight] = useState(defaultHeight);
  // Any change to the host's context may change the view's own UI, which the frame's size depends on.
  const dimensions = useAtomValue(hostContextAtom)?.containerDimensions;

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    const shown = new AbortController();
    showDiorama({
      frame,
      id,
      versionId,
      startPath,
      startHash,
      store,
      queryClient,
      comments,
      signal: AbortSignal.any([viewTeardown.signal, shown.signal]),
      events: {
        listed: setListed,
        connected: (framing) => {
          framingRef.current = framing;
          setConnected(true);
          setNotice(undefined);
        },
        failed: setNotice,
        revealed: () => {
          // A slow page may still show after the timeout's message.
          setNotice(undefined);
          setRevealed(true);
        },
        reloadHeld: (reload) => {
          setHeldReload({ reload });
        },
        pageShown: (page) => {
          setHeldReload(undefined);
          setShownPage(page);
        },
        hashChanged: setPageHash,
        heightChanged: (height) => {
          setPageHeight(height === "default" ? defaultHeight : height);
        },
      },
    });
    // Removing the frame stops its page at once, and none of its events follow.
    return () => {
      shown.abort();
      forgetPageContext().catch(console.error);
    };
  }, [id, versionId, startPath, startHash, store, comments, queryClient]);

  useEffect(() => {
    updateNoticeContext(
      notice && noticeSummary({ diorama: { id, title, authorship }, notice, entryHref }),
    ).catch(console.error);
  }, [notice, id, title, authorship, entryHref]);

  /**
   * A fixed container height is filled by CSS. Under a maximum, the page gets what the view's own
   * UI leaves and scrolls past it, rather than being clipped by the host.
   */
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    if (isFixedHeight(dimensions)) {
      frame.style.removeProperty("height");
      return;
    }
    const ownUiHeight = () =>
      document.documentElement.getBoundingClientRect().height -
      frame.getBoundingClientRect().height;
    const limit =
      dimensions?.maxHeight === undefined
        ? unboundedMaxHeight
        : Math.max(dimensions.maxHeight - ownUiHeight(), minFrameHeight);
    frame.style.height = `${Math.min(Math.max(pageHeight, 1), limit)}px`;
  });

  return (
    <CommentsContext value={comments}>
      <ViewTopBar
        title={title}
        notLatest={isBehindLatest(versionChoice)}
        archived={archived}
        link={browserLink}
        entryLink={entryLink}
        subpage={subpageOf(shownPage)}
        loading={shownPage || notice ? undefined : { path: startPath }}
        center={<CommentsBar disabled={!connected} />}
        menu={
          <ViewDioramaMenu
            id={id}
            role={role}
            owner={owner}
            inSpace={inSpace}
            url={url}
            moveUrl={moveUrl}
            versionId={versionId}
            title={title}
            authorship={authorship}
            description={description}
            pinned={pinned}
            archived={archived}
            versionChoice={versionChoice}
          />
        }
      />
      <HostRefusalNotice onResize={setRefusalHeight} />
      <NewerVersionNotice
        version={newer.offered}
        onShow={() => {
          newer.showOffered().catch(console.error);
        }}
      />
      <AccessEndedNotice
        held={notice ? undefined : heldReload}
        onDismiss={() => {
          setHeldReload(undefined);
        }}
      />
      {notice && <NoticeMessage notice={notice} browserLink={browserLink} />}
      {/* Pages run on their diorama's host: they can't reach this view's storage, cookies or host bridge. */}
      <div id="stage" className={cx(commentsStageStyle, styles.stage)} hidden={!revealed}>
        {/* The embed host's frame page frames the diorama's, whose sandbox it can only narrow. */}
        <iframe
          id="page"
          ref={frameRef}
          title={title}
          sandbox={framedPageSandbox}
          className={cx(styles.frame, fadeInStyle)}
        />
        {connected && (
          <>
            <CommentMarkers />
            <PickingHint />
          </>
        )}
      </div>
      {connected && (
        <HiddenBehindPageMessage>
          <CommentComposer />
          <ThreadPopover />
          <ListPopover />
        </HiddenBehindPageMessage>
      )}
      <PageMessageDialog />
    </CommentsContext>
  );
};
