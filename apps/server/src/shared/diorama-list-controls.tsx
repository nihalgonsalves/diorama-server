import { Menu } from "@base-ui/react/menu";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import type { ListScope } from "@diorama-server/core/dioramas/diorama-store";
import { Check, LayoutGrid, List, ListFilter, RefreshCw, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, use, useEffect, useEffectEvent, useRef } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button, buttonGroup } from "#styled-system/recipes";

import { searchQuerySchema } from "./diorama-tools.ts";
import { iconStyle } from "./icon.ts";
import { inputStyle } from "./input.ts";
import { type ListLayout, listLayoutSchema } from "./list-layout.ts";
import type { ListSearch } from "./list-search.ts";
import { MenuCollisionContext } from "./menu-collision.ts";
import { menuStyles } from "./menu.ts";
import { ScopeTabs } from "./scope-tabs.tsx";
import { useIsHydrated } from "./use-is-hydrated.ts";

const searchDelay = Temporal.Duration.from({ milliseconds: 300 });

const styles = {
  ...menuStyles,
  controls: hstack({
    gap: "2",
    marginBottom: "4",
    "body:has([data-hides-list-controls]) &": { "&:not(:focus-within)": { display: "none" } },
  }),
  chip: cx(
    button(),
    css({
      gap: "1",
      marginBottom: "4",
      borderRadius: "full",
      background: "background-secondary",
    }),
  ),
  search: css({ display: "block", flex: "1", minWidth: "0" }),
  filtered: css({ background: "background-secondary" }),
};

const layouts = [
  { value: "grid", label: "Grid", Icon: LayoutGrid },
  { value: "list", label: "List", Icon: List },
] as const satisfies { value: ListLayout; label: string; Icon: unknown }[];

const statusLabel = (archived: boolean) => (archived ? "Archived" : "Active");

/**
 * Searches once typing pauses, or at once on Enter: the view's frame may not allow form
 * submissions. Without JavaScript, the form submits `q`, and the filters that are set, to the current page.
 */
export const DioramaListControls = ({
  search: { query, scope, archived },
  onSearch,
  onPreview,
  scopes,
  orgName,
  hrefFor,
  layout,
  onLayoutChange,
  moreItems,
  moreTabs,
  spaceName,
  refresh,
}: {
  search: ListSearch;
  onSearch: (search: ListSearch) => void;
  onPreview?: (search: ListSearch) => void;
  scopes?: readonly ListScope[] | undefined;
  orgName?: string | undefined;
  hrefFor?: (search: ListSearch) => string;
  layout: ListLayout;
  onLayoutChange: (layout: ListLayout) => void;
  moreItems?: ReactNode;
  moreTabs?: ReactNode;
  spaceName?: string | undefined;
  refresh?: { onRefresh: () => void; refreshing: boolean };
}) => {
  const isHydrated = useIsHydrated();
  const input = useRef<HTMLInputElement>(null);
  const filterTrigger = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const searched = useRef(query?.trim() ?? "");

  const cancelWaiting = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
  };

  const submit = (typed: string, change: Partial<Omit<ListSearch, "query">> = {}) => {
    cancelWaiting();
    searched.current = typed;
    onSearch({ query: typed === "" ? undefined : typed, scope, archived, ...change });
  };

  const search = (value: string) => {
    const trimmed = value.trim();
    if (trimmed === searched.current) cancelWaiting();
    else submit(trimmed);
  };

  const searchSoon = (field: HTMLInputElement) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (field.isConnected) search(field.value);
    }, searchDelay.total("milliseconds"));
  };

  // Text typed before hydration raised no change event.
  const searchTyped = useEffectEvent(() => {
    if (input.current) searchSoon(input.current);
  });
  useEffect(() => {
    searchTyped();
    return () => {
      clearTimeout(timer.current);
    };
  }, []);

  // Lists can come from elsewhere, such as the model's own search.
  useEffect(() => {
    searched.current = query ?? "";
    if (input.current && input.current !== document.activeElement) {
      input.current.value = query ?? "";
    }
  }, [query]);

  const searchNow = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    search(event.currentTarget.value);
  };

  /** With any text still waiting to be searched, which would otherwise undo this. */
  const filter = (change: Partial<Omit<ListSearch, "query">>) => {
    submit(input.current?.value.trim() ?? searched.current, change);
  };

  return (
    <>
      {spaceName === undefined && (
        <ScopeTabs
          scope={scope}
          scopes={scopes}
          orgName={orgName}
          hrefFor={hrefFor && ((to) => hrefFor({ query, scope: to, archived }))}
          onPick={(picked) => {
            filter({ scope: picked });
          }}
          onPreview={
            onPreview &&
            ((previewed) => {
              onPreview({ query, scope: previewed, archived });
            })
          }
          moreTabs={moreTabs}
        />
      )}
      <div className={styles.controls}>
        <search className={styles.search}>
          <form>
            <input
              // So that going back to another tab drops what was typed here, even with focus or unsearched.
              key={scope}
              ref={input}
              type="search"
              name="q"
              defaultValue={query}
              maxLength={searchQuerySchema.maxLength ?? undefined}
              aria-label={`Search ${spaceName ?? "library"}`}
              placeholder="Search titles and descriptions"
              className={inputStyle}
              onKeyDown={searchNow}
              onChange={(event) => {
                searchSoon(event.currentTarget);
              }}
              onBlur={(event) => {
                if (timer.current !== undefined) search(event.currentTarget.value);
              }}
            />
            {scope !== "direct" && <input type="hidden" name="scope" value={scope} />}
            {archived && <input type="hidden" name="archived" value="true" />}
          </form>
        </search>
        <ToggleGroup
          aria-label="Layout"
          className={buttonGroup()}
          value={[layout]}
          disabled={!isHydrated}
          onValueChange={([picked]) => {
            // Pressing the pressed one again leaves none picked: it stays.
            if (picked !== undefined) onLayoutChange(listLayoutSchema.parse(picked));
          }}
        >
          {layouts.map(({ value, label, Icon }) => (
            <Toggle
              key={value}
              value={value}
              className={button({ size: "icon" })}
              aria-label={label}
              title={label}
            >
              <Icon className={iconStyle} />
            </Toggle>
          ))}
        </ToggleGroup>
        <Menu.Root>
          <Menu.Trigger
            ref={filterTrigger}
            className={cx(
              button({ size: "icon", variant: "ghost" }),
              styles.trigger,
              archived && styles.filtered,
            )}
            aria-label={`Filter: ${statusLabel(archived)}`}
            title="Filter"
            disabled={!isHydrated}
          >
            <ListFilter className={iconStyle} />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner
              align="end"
              sideOffset={4}
              collisionAvoidance={use(MenuCollisionContext)}
            >
              <Menu.Popup className={styles.popup}>
                <Menu.RadioGroup
                  value={archived}
                  onValueChange={(picked: unknown) => {
                    if (picked !== archived) filter({ archived: picked === true });
                  }}
                >
                  {[false, true].map((value) => (
                    <Menu.RadioItem
                      key={statusLabel(value)}
                      value={value}
                      closeOnClick
                      className={styles.radioItem}
                    >
                      <Menu.RadioItemIndicator keepMounted className={styles.check}>
                        <Check className={iconStyle} />
                      </Menu.RadioItemIndicator>
                      {statusLabel(value)}
                    </Menu.RadioItem>
                  ))}
                </Menu.RadioGroup>
                {moreItems !== undefined && (
                  <>
                    <Menu.Separator className={styles.separator} />
                    {moreItems}
                  </>
                )}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
        {refresh && (
          <button
            type="button"
            className={button({ size: "icon", variant: "ghost" })}
            aria-label="Refresh"
            title="Refresh"
            aria-busy={refresh.refreshing}
            onClick={() => {
              if (!refresh.refreshing) refresh.onRefresh();
            }}
          >
            <RefreshCw className={iconStyle} />
          </button>
        )}
      </div>
      {archived && (
        <button
          type="button"
          className={styles.chip}
          aria-label="Archived: remove filter"
          disabled={!isHydrated}
          onClick={() => {
            filterTrigger.current?.focus();
            filter({ archived: false });
          }}
        >
          Archived
          <X className={iconStyle} />
        </button>
      )}
    </>
  );
};
