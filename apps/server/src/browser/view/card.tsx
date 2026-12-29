import { versionSuffix } from "@diorama-server/core/orgs/org-paths";
import { useSetAtom } from "jotai";

import { css } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import { ThumbnailPlaceholder } from "../../shared/diorama-grid.tsx";

import { HostRefusalNotice } from "./host-refusal.tsx";
import { OpenInBrowser } from "./open-in-browser.tsx";
import { type DioramaSummary, screenAtom, shownDiorama } from "./state.ts";
import { Thumbnail } from "./thumbnail.tsx";

const styles = {
  card: css({
    display: "grid",
    gridTemplateColumns: "[minmax(0, 10rem) minmax(0, 1fr)]",
    alignItems: "center",
    gap: "4",
    padding: "3",
  }),
  thumbnail: css({
    display: "grid",
    width: "full",
    aspectRatio: "[1200 / 630]",
    objectFit: "cover",
    overflow: "hidden",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-secondary",
    borderRadius: "md",
    background: "background-secondary",
  }),
  details: css({ display: "flex", flexDirection: "column", gap: "1" }),
  title: css({ truncate: true, fontSize: "text-md", lineHeight: "text-md", fontWeight: "medium" }),
  meta: css({ color: "text-secondary", fontSize: "text-xs", lineHeight: "text-xs" }),
  actions: css({ display: "flex", alignItems: "center", gap: "2", marginTop: "2" }),
};

export const PublishedCard = ({ diorama }: { diorama: DioramaSummary }) => {
  const setScreen = useSetAtom(screenAtom);
  const version = diorama.current_version;
  return (
    <>
      <HostRefusalNotice />
      <article className={styles.card} aria-label={diorama.title}>
        {diorama.has_thumbnail ? (
          <Thumbnail diorama={diorama} className={styles.thumbnail} />
        ) : (
          <ThumbnailPlaceholder className={styles.thumbnail} />
        )}
        <div className={styles.details}>
          <span className={styles.title}>{diorama.title}</span>
          <span className={styles.meta}>Version {version.number}</span>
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
            <OpenInBrowser url={`${diorama.url}${versionSuffix(version.id)}`} icon />
          </div>
        </div>
      </article>
    </>
  );
};
