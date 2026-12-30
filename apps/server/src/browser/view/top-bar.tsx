import { useAtomValue, useSetAtom } from "jotai";
import { Maximize2, Minimize2 } from "lucide-react";
import type { ReactNode } from "react";

import { button } from "#styled-system/recipes";

import { Breadcrumb, type EntryLink, type Home, type Subpage } from "../../shared/breadcrumb.tsx";
import { iconStyle } from "../../shared/icon.ts";
import { Tooltip } from "../../shared/tooltip.tsx";
import { TopBar } from "../../shared/top-bar.tsx";

import { changeDisplayMode } from "./host-refusal.tsx";
import { OpenInBrowser } from "./open-in-browser.tsx";
import { availableDisplayModesAtom, displayModeAtom, listSearchAtom, screenAtom } from "./state.ts";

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
  const listed = useAtomValue(listSearchAtom) !== undefined;
  const setScreen = useSetAtom(screenAtom);
  const renderHome: Home["render"] = ({ className, children }) => (
    <button
      type="button"
      className={className}
      onClick={() => {
        setScreen({ kind: "list", tellModel: true });
      }}
    >
      {children}
    </button>
  );
  return (
    <TopBar
      start={
        <Breadcrumb
          title={title}
          notLatest={notLatest}
          archived={archived}
          home={listed ? { label: document.title, render: renderHome } : undefined}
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
