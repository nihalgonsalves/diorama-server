import { useEffect, useEffectEvent, useState } from "react";

import { css, cx } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import type { VersionEntry } from "../shared/diorama-tools.ts";
import { noticeStyle } from "../shared/notice.ts";

import type { RuntimeHost } from "./runtime-host.ts";

export const useNewerVersion = ({
  newest,
  latest,
  follows,
  paused = false,
  runtime,
  show,
}: {
  newest: VersionEntry | undefined;
  latest: VersionEntry | undefined;
  follows: boolean;
  paused?: boolean;
  runtime: () => Pick<RuntimeHost, "canLeave"> | undefined;
  show: (version: VersionEntry) => Promise<"shown" | "unreachable">;
}) => {
  const [heldOff, setHeldOff] = useState(0);
  const published = latest !== undefined && newest !== undefined && latest.number > newest.number;
  const canLeave = async () => (await runtime()?.canLeave()) ?? true;
  const offered = published && (!follows || heldOff === latest.number) ? latest : undefined;

  const arrive = useEffectEvent(async (version: VersionEntry) => {
    if (!(await canLeave()) || (await show(version)) === "unreachable") {
      // An older version's answer may come after a newer one's.
      setHeldOff((held) => Math.max(held, version.number));
    }
  });
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- only once the page answers
    if (published && follows && !paused) arrive(latest).catch(console.error);
  }, [published, follows, paused, latest]);

  // Pages that save their work as they're hidden may let go once they are.
  const retry = useEffectEvent(async () => {
    if (offered && document.visibilityState === "hidden" && (await canLeave())) await show(offered);
  });
  useEffect(() => {
    if (!follows || paused || !offered) return undefined;
    const onVisibilityChange = () => {
      retry().catch(console.error);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [follows, paused, offered]);

  return {
    offered,
    showOffered: async () => (offered ? show(offered) : "shown"),
  };
};

export const NewerVersionNotice = ({
  version,
  onShow,
}: {
  version: VersionEntry | undefined;
  onShow: () => void;
}) =>
  version && (
    <output className={cx(noticeStyle, css({ alignItems: "center" }))}>
      Version {version.number} is available.
      <button type="button" className={button()} onClick={onShow}>
        Show latest
      </button>
    </output>
  );
