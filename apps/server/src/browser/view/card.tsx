import { versionSuffix } from "@diorama-server/core/orgs/org-paths";
import { useSetAtom } from "jotai";

import { css, cx } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import { CardThumbnail, cardStyles } from "./card-parts.tsx";
import { HostRefusalNotice } from "./host-refusal.tsx";
import { useChatGptOpenInAppUrl } from "./open-in-app.ts";
import { OpenInBrowser } from "./open-in-browser.tsx";
import { type DioramaSummary, screenAtom, shownDiorama } from "./state.ts";

const styles = {
  card: cx(
    cardStyles.row,
    css({
      gridTemplateColumns: "[minmax(0, 10rem) minmax(0, 1fr)]",
      alignItems: "center",
      gap: "4",
    }),
  ),
  details: css({ display: "flex", flexDirection: "column", gap: "1" }),
  actions: css({ display: "flex", alignItems: "center", gap: "2", marginTop: "2" }),
};

export const PublishedCard = ({ diorama }: { diorama: DioramaSummary }) => {
  const setScreen = useSetAtom(screenAtom);
  const version = diorama.current_version;
  const versionUrl = `${diorama.url}${versionSuffix(version.id)}`;
  useChatGptOpenInAppUrl(versionUrl);
  return (
    <>
      <HostRefusalNotice />
      <article className={styles.card} aria-label={diorama.title}>
        <CardThumbnail diorama={diorama} hasThumbnail={diorama.has_thumbnail} />
        <div className={styles.details}>
          <span className={cardStyles.title}>{diorama.title}</span>
          <span className={cardStyles.meta}>Version {version.number}</span>
          <div className={styles.actions}>
            <button
              type="button"
              className={button({ variant: "primary" })}
              onClick={() => {
                setScreen({
                  kind: "diorama",
                  diorama: shownDiorama(diorama, "published"),
                });
              }}
            >
              Show
            </button>
            <OpenInBrowser url={versionUrl} icon />
          </div>
        </div>
      </article>
    </>
  );
};
