"use client";

import { Tabs } from "@base-ui/react/tabs";
import { parse } from "bowser";
import { useState } from "react";

import { css, cx } from "#styled-system/css";

import { tabStyles } from "../../shared/tabs.ts";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { StepList } from "../step-list.tsx";

import { type InstallGuide, installGuides } from "./install-guide-steps.ts";

const styles = {
  guides: cx("not-prose", css({ marginBlock: "6" })),
  tabs: cx(tabStyles.tabs, css({ marginBottom: "6" })),
};

const guideForThisBrowser = (): InstallGuide["id"] => {
  const { browser, os } = parse(navigator.userAgent);
  const isIPadPosingAsMac = navigator.maxTouchPoints > 1;
  switch (os.name) {
    case "iOS":
      return "ios-safari";
    case "Android":
      return "android-chrome";
    case "macOS":
      if (isIPadPosingAsMac) return "ios-safari";
      return browser.name === "Safari" ? "mac-safari" : "chrome-desktop";
    case undefined:
    default:
      return "chrome-desktop";
  }
};

export const InstallGuides = () => {
  const isHydrated = useIsHydrated();
  const [picked, setPicked] = useState<InstallGuide["id"]>();
  const shown = picked ?? (isHydrated ? guideForThisBrowser() : "ios-safari");
  return (
    <Tabs.Root className={styles.guides} value={shown} onValueChange={setPicked}>
      <Tabs.List className={styles.tabs} aria-label="Your browser">
        {installGuides.map(({ id, title }) => (
          <Tabs.Tab key={id} value={id} className={tabStyles.tab} disabled={!isHydrated}>
            {title}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {installGuides.map(({ id, steps }) => (
        <Tabs.Panel key={id} value={id} keepMounted>
          <StepList steps={steps} />
        </Tabs.Panel>
      ))}
    </Tabs.Root>
  );
};
