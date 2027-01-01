import { useAtomValue, useSetAtom } from "jotai";
import { Maximize2, Minimize2 } from "lucide-react";
import type { ReactNode } from "react";

import { css } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import { Breadcrumb, type EntryLink, type Home, type Subpage } from "../../shared/breadcrumb.tsx";
import { iconStyle } from "../../shared/icon.ts";
import { Tooltip } from "../../shared/tooltip.tsx";
import { TopBar } from "../../shared/top-bar.tsx";

import { changeDisplayMode } from "./host-refusal.tsx";
import { OpenInBrowser } from "./open-in-browser.tsx";
import { availableDisplayModesAtom, displayModeAtom, listSearchAtom, screenAtom } from "./state.ts";

const styles = {
  notice: css({ display: "flex", alignItems: "center", paddingTop: "3", paddingInline: "3" }),
  toggle: css({ marginInlineStart: "auto" }),
};

const DisplayModeToggle = () => {
  const displayMode = useAtomValue(displayModeAtom);
  const available = useAtomValue(availableDisplayModesAtom);
  const next = displayMode === "fullscreen" ? "inline" : "fullscreen";
  if (!available.includes(next)) return null;
  const label = next === "fullscreen" ? "Expand" : "Collapse";
  const Icon = next === "fullscreen" ? Maximize2 : Minimize2;
  return (
    <Tooltip label={label}>
      <button
        type="button"
        id="display-mode"
        className={button({ size: "icon", variant: "ghost" })}
        aria-label={label}
        onClick={() => {
          changeDisplayMode(next);
        }}
      >
        <Icon className={iconStyle} />
      </button>
    </Tooltip>
  );
};

const useHome = (): Home | undefined => {
  const listed = useAtomValue(listSearchAtom) !== undefined;
  const setScreen = useSetAtom(screenAtom);
  if (!listed) return undefined;
  return {
    label: document.title,
    render: ({ className, children }) => (
      <button
        type="button"
        className={className}
        onClick={() => {
          setScreen({ kind: "list", tellModel: true });
        }}
      >
        {children}
      </button>
    ),
  };
};

export const NoticeTopBar = () => {
  const home = useHome();
  const isFullscreen = useAtomValue(displayModeAtom) === "fullscreen";
  if (!home && !isFullscreen) return null;
  return (
    <div className={styles.notice}>
      {home && (
        <nav>
          {home.render({ className: button({ variant: "link" }), children: `← ${home.label}` })}
        </nav>
      )}
      {isFullscreen && (
        <div className={styles.toggle}>
          <DisplayModeToggle />
        </div>
      )}
    </div>
  );
};

export const ViewTopBar = ({
  title,
  notLatest,
  archived,
  link,
  entryLink,
  subpage,
  loading,
  center,
  menu,
}: {
  title: string;
  notLatest: boolean;
  archived: boolean;
  link: string;
  entryLink: EntryLink;
  subpage: Subpage | undefined;
  loading: Subpage | undefined;
  center: ReactNode;
  menu: ReactNode;
}) => {
  const home = useHome();
  return (
    <TopBar
      start={
        <Breadcrumb
          title={title}
          notLatest={notLatest}
          archived={archived}
          home={home}
          entryLink={entryLink}
          subpage={subpage}
          loading={loading}
          menu={menu}
        />
      }
      center={center}
      end={
        <>
          <OpenInBrowser url={link} icon />
          <DisplayModeToggle />
        </>
      }
    />
  );
};
