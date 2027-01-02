import { keepPreviousData, noop, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { atom, useAtom, useAtomValue, useSetAtom } from "jotai";
import { ChevronLeft } from "lucide-react";
import { type MouseEvent, useCallback, useEffect, useRef, useState, useTransition } from "react";

import { css } from "#styled-system/css";
import { flex, hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { type DioramaCard, DioramaGrid } from "../../shared/diorama-grid.tsx";
import { DioramaListControls } from "../../shared/diorama-list-controls.tsx";
import { EmptyList } from "../../shared/empty-list.tsx";
import { iconStyle } from "../../shared/icon.ts";
import { isMiddleClick, opensElsewhere } from "../../shared/links.ts";
import { scopesIn } from "../../shared/list-search.ts";
import { MenuCollisionContext } from "../../shared/menu-collision.ts";
import { statusStyle } from "../../shared/status.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { PublishedCard } from "./card.tsx";
import { DebugScreen } from "./debug.tsx";
import {
  dioramaListOptions,
  refreshStaleList,
  refreshWhileShown,
  searchOf,
} from "./diorama-list-query.ts";
import { DioramaScreen } from "./diorama.tsx";
import { fixedHeight, isFixedHeight } from "./host-document.ts";
import { HostRefusalNotice, openThroughHost } from "./host-refusal.tsx";
import { listPageAt, pageSizes } from "./list-page.ts";
import { listScreenStyle, useListContext } from "./list-screen.ts";
import { listSummary, updateListContext } from "./model-context.ts";
import { useChatGptOpenInAppUrl } from "./open-in-app.ts";
import { Pager } from "./pager.tsx";
import { SpacesScreen, SpacesTab } from "./spaces-screen.tsx";
import {
  displayModeAtom,
  hostCapabilitiesAtom,
  hostContextAtom,
  listSearchAtom,
  listStartAtom,
  pickedListLayoutAtom,
  screenAtom,
  shownDiorama,
  viewElementId,
  type ViewSearch,
  viewStore,
} from "./state.ts";
import { Thumbnail } from "./thumbnail.tsx";
import { ViewDioramaMenu } from "./view-diorama-menu.tsx";

const styles = {
  // Not on body: hosts that write the view into their own document may reset body's padding.
  view: css({
    outline: "none",
    paddingTop: "safe-inset-top",
    paddingRight: "safe-inset-right",
    paddingBottom: "safe-inset-bottom",
    paddingLeft: "safe-inset-left",
    [fixedHeight]: { display: "flex", flexDirection: "column", height: "full" },
  }),
  space: hstack({ gap: "2", marginBottom: "4" }),
  spaceName: css({ margin: "0", minWidth: "0", fontSize: "text-md", overflowWrap: "anywhere" }),
  more: flex({ justify: "center", marginTop: "4" }),
};

// A view that grows has room below, but one shorter than its menu has none above.
const openDownwards = { side: "none", fallbackAxisSide: "none" } as const;

// Inline, hosts clip tall views, well below the maximum height some of them give.
const growsToFitAtom = atom(
  (get) =>
    get(displayModeAtom) !== "fullscreen" &&
    !isFixedHeight(get(hostContextAtom)?.containerDimensions),
);

const isSameList = (
  one: Pick<ViewSearch, "scope" | "space">,
  other: Pick<ViewSearch, "scope" | "space">,
) => one.scope === other.scope && one.space?.id === other.space?.id;

const DioramaList = ({ tellModel }: { tellModel: boolean }) => {
  const [search, setSearch] = useAtom(listSearchAtom);
  const [pickedLayout, pickLayout] = useAtom(pickedListLayoutAtom);
  const [listStart, setListStart] = useAtom(listStartAtom);
  const paged = useAtomValue(growsToFitAtom);
  const queryClient = useQueryClient();
  const [refreshing, startRefreshing] = useTransition();
  const setScreen = useSetAtom(screenAtom);
  const capabilities = useAtomValue(hostCapabilitiesAtom);
  const [shownAt] = useState(() => Temporal.Now.instant());
  const [onScreen, setOnScreen] = useState(false);
  const observeOnScreen = useCallback(
    (list: HTMLElement) => {
      const observer = new IntersectionObserver((entries) => {
        const isOnScreen = entries.at(-1)?.isIntersecting ?? false;
        setOnScreen(isOnScreen);
        if (isOnScreen) refreshStaleList(queryClient).catch(console.error);
      });
      observer.observe(list);
      return () => {
        observer.disconnect();
      };
    },
    [queryClient],
  );
  const query = search?.query;
  const scope = search?.scope ?? "direct";
  const archived = search?.archived ?? false;
  const space = search?.space;
  const listing = useInfiniteQuery({
    ...dioramaListOptions({ query, scope, archived, space }),
    // Until a search's results arrive, the list searched before stays.
    placeholderData: keepPreviousData,
    ...(onScreen ? refreshWhileShown : {}),
  });
  // And after a search fails, which leaves its query without data.
  const [listed, setListed] = useState(listing.data);
  // The list stays still behind an open menu or dialog, which would close if its card went away.
  const [openMenuId, setOpenMenuId] = useState<DioramaCard["id"]>();
  if (openMenuId === undefined && listing.data !== undefined && listing.data !== listed) {
    setListed(listing.data);
  }

  useListContext();

  const listedHere = useRef(tellModel);
  useEffect(() => {
    if (listedHere.current && listed) updateListContext(listSummary(listed)).catch(console.error);
  }, [listed]);

  const searchFor = (next: ViewSearch) => {
    listedHere.current = true;
    setSearch(next);
  };

  const otherTabFailed =
    listing.isError && listed !== undefined && !isSameList(searchOf(listed), { scope, space });
  useChatGptOpenInAppUrl(otherTabFailed ? undefined : listed?.list_url);
  const notice = listing.isFetchNextPageError
    ? "More items couldn't be loaded."
    : listing.isRefetchError
      ? "Your library couldn't be refreshed."
      : listing.isError
        ? "Your library couldn't be loaded."
        : undefined;

  const scopes = listed && scopesIn({ kind: listed.org_kind });
  const layout = pickedLayout ?? (paged ? "list" : "grid");
  const isSameSearch =
    listed !== undefined &&
    listStart !== undefined &&
    listStart.search.query === listed.query &&
    isSameList(listStart.search, searchOf(listed)) &&
    listStart.search.archived === (listed.archived ?? false);
  const page =
    paged && listed
      ? listPageAt(isSameSearch ? listStart.start : 0, pageSizes[layout], listed)
      : undefined;

  const moveTo = async (start: number) => {
    if (!listed || !page) return;
    if (start === page.next && page.nextNeedsMore) {
      listedHere.current = true;
      const { isError } = await listing.fetchNextPage();
      if (isError || viewStore.get(listSearchAtom) !== search) return;
    }
    setListStart({ search: searchOf(listed), start });
  };

  /** Here, links open in the view, or through the host when asked to open elsewhere: the view's frame mustn't navigate. */
  const follow = (diorama: DioramaCard, event: MouseEvent) => {
    event.preventDefault();
    if (opensElsewhere(event)) {
      if (capabilities?.openLinks) openThroughHost(diorama.url);
    } else {
      setScreen({ kind: "diorama", diorama: shownDiorama(diorama, "person") });
    }
  };

  return (
    <>
      <HostRefusalNotice />
      {notice !== undefined && (
        <p role="alert" className={statusStyle}>
          {notice}
        </p>
      )}
      <section ref={observeOnScreen} aria-label="Library" className={listScreenStyle}>
        {space && (
          <div className={styles.space}>
            <button
              type="button"
              className={button({ variant: "ghost" })}
              onClick={() => {
                setScreen({ kind: "spaces" });
              }}
            >
              <ChevronLeft className={iconStyle} aria-hidden="true" />
              Spaces
            </button>
            <h1 className={styles.spaceName}>
              <bdi>{withVisibleCharacters(space.name)}</bdi>
            </h1>
          </div>
        )}
        <DioramaListControls
          search={{ query, scope, archived }}
          scopes={scopes}
          onSearch={(next) => {
            searchFor({ ...next, space });
          }}
          spaceName={space && withVisibleCharacters(space.name)}
          moreTabs={listed?.org_kind === "team" && <SpacesTab />}
          layout={layout}
          onLayoutChange={pickLayout}
          onPreview={(previewed) => {
            queryClient.infiniteQuery(dioramaListOptions(previewed)).catch(noop);
          }}
          refresh={{
            onRefresh: () => {
              listedHere.current = true;
              startRefreshing(async () => {
                await listing.refetch();
              });
            },
            refreshing,
          }}
        />
        {listed && !otherTabFailed && (
          <div data-layout={layout} data-paged={paged ? "" : undefined}>
            <DioramaGrid
              dioramas={(page ?? listed).dioramas}
              showOwners={listed.space === undefined}
              pinned={page ? undefined : listed.pinned_dioramas}
              markPinned={paged}
              empty={
                <EmptyList
                  search={searchOf(listed)}
                  scopes={listed.space ? [] : scopes}
                  spaceName={listed.space && withVisibleCharacters(listed.space.name)}
                  renderSearch={({ search: to, className, children }) => (
                    <button
                      type="button"
                      className={className}
                      onClick={() => {
                        searchFor({ ...to, space: listed.space });
                      }}
                    >
                      {children}
                    </button>
                  )}
                />
              }
              now={Temporal.Instant.fromEpochMilliseconds(
                Math.max(shownAt.epochMilliseconds, listing.dataUpdatedAt),
              )}
              renderLink={({ diorama, className, children }) => {
                const onClick = (event: MouseEvent) => {
                  follow(diorama, event);
                };
                return (
                  <a
                    href={diorama.url}
                    className={className}
                    onClick={onClick}
                    onAuxClick={(event) => {
                      if (isMiddleClick(event)) onClick(event);
                    }}
                  >
                    {children}
                  </a>
                );
              }}
              renderMenu={(diorama) => (
                <ViewDioramaMenu
                  id={diorama.id}
                  role={diorama.role}
                  owner={diorama.owner}
                  inSpace={diorama.space_id !== undefined}
                  url={diorama.url}
                  moveUrl={diorama.move_url}
                  versionId={diorama.current_version.id}
                  title={diorama.title}
                  authorship={diorama.current_version}
                  description={diorama.description}
                  pinned={diorama.pinned ?? false}
                  archived={diorama.archived ?? false}
                  onMenuOrDialogOpenChange={(isOpen) => {
                    setOpenMenuId((current) =>
                      isOpen ? diorama.id : current === diorama.id ? undefined : current,
                    );
                  }}
                />
              )}
              Thumbnail={Thumbnail}
            />
            {!page && listed.next_cursor !== undefined && (
              <div className={styles.more}>
                <button
                  type="button"
                  className={button()}
                  aria-busy={listing.isFetchingNextPage}
                  onClick={() => {
                    listedHere.current = true;
                    listing.fetchNextPage().catch(console.error);
                  }}
                >
                  More
                </button>
              </div>
            )}
            {page && (page.previous ?? page.next) !== undefined && (
              <Pager
                page={page}
                loading={listing.isFetchingNextPage}
                onMove={(start) => {
                  moveTo(start).catch(console.error);
                }}
              />
            )}
          </div>
        )}
      </section>
    </>
  );
};

const Screen = () => {
  const screen = useAtomValue(screenAtom);
  switch (screen.kind) {
    case "loading":
      return <p className={statusStyle}>Loading…</p>;
    case "status":
      return <p className={statusStyle}>{screen.message}</p>;
    case "list":
      return <DioramaList tellModel={screen.tellModel} />;
    case "spaces":
      return <SpacesScreen />;
    case "card":
      return <PublishedCard diorama={screen.diorama} />;
    case "diorama":
      return (
        <DioramaScreen
          key={`${screen.diorama.id}/${screen.diorama.versionId}/${screen.diorama.attempt ?? 0}`}
          diorama={screen.diorama}
        />
      );
    case "debug":
      return <DebugScreen clientInfo={screen.clientInfo} />;
    case "closed":
      break;
  }
  return null;
};

export const View = () => {
  const growsToFit = useAtomValue(growsToFitAtom);
  return (
    <MenuCollisionContext value={growsToFit ? openDownwards : undefined}>
      <div id={viewElementId} className={styles.view} tabIndex={-1}>
        <Screen />
      </div>
    </MenuCollisionContext>
  );
};
