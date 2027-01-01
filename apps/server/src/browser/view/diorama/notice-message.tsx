import { useAtomValue } from "jotai";
import type { ComponentProps, ReactNode } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { connectDocsPath } from "../../../shared/docs.ts";
import { Fact, Facts, HostFacts } from "../../view-report.tsx";
import { CardThumbnail, cardStyles } from "../card-parts.tsx";
import { HostLink } from "../host-link.tsx";
import {
  hostCapabilitiesAtom,
  hostDetailsAtom,
  type ShownDiorama,
  viewElementId,
} from "../state.ts";

import { connectorHint } from "./connector-hint.ts";
import { type FailedNotice, type Notice, noticeLines, retryMayHelp } from "./notice.ts";

const wide = "@container (width >= 30rem)";

const styles = {
  notice: css({ containerType: "inline-size", outline: "none" }),
  noAccess: css({
    padding: "3",
    "& p": { margin: "0" },
    "& p:first-child": { fontWeight: "medium" },
    "& p:not(:first-child)": { marginTop: "1", color: "text-secondary" },
  }),
  card: cx(
    cardStyles.row,
    css({
      gridTemplateColumns: "[6rem minmax(0, 1fr)]",
      gridTemplateAreas: "'thumbnail heading' 'body body'",
      columnGap: "4",
      rowGap: "3",
      [wide]: {
        gridTemplateColumns: "[13rem minmax(0, 1fr)]",
        gridTemplateRows: "[auto 1fr]",
        gridTemplateAreas: "'thumbnail heading' 'thumbnail body'",
        rowGap: "1",
      },
    }),
  ),
  thumbnail: css({ gridArea: "thumbnail", alignSelf: "start" }),
  heading: css({ gridArea: "heading", display: "flex", alignItems: "flex-start", gap: "2" }),
  titles: css({
    flex: "1",
    minWidth: "0",
    [wide]: { display: "flex", alignItems: "baseline", gap: "2" },
  }),
  title: cx(cardStyles.title, css({ display: "block", minWidth: "0" })),
  version: cx(cardStyles.meta, css({ flexShrink: "0" })),
  /** Keeps the taller menu button from stretching the title's line. */
  menu: css({ flexShrink: "0", marginBlock: "-1" }),
  body: css({
    gridArea: "body",
    display: "flex",
    flexDirection: "column",
    justifyContent: "space-between",
    gap: "3",
    minWidth: "0",
  }),
  problem: css({ margin: "0", color: "text-secondary" }),
  actions: hstack({ gap: "2", flexWrap: "wrap" }),
  link: css({ color: "text-primary" }),
  strip: cx(
    cardStyles.meta,
    css({
      margin: "0",
      padding: "3",
      borderTopWidth: "regular",
      borderTopStyle: "solid",
      borderTopColor: "border-secondary",
      overflowWrap: "anywhere",
    }),
  ),
  summary: css({ cursor: "pointer" }),
  facts: css({ marginTop: "2" }),
};

/** What had the focus, such as “Try again” or the page, has gone or is hidden by now. */
const takeLostFocus = (element: HTMLElement | null) => {
  const focused = document.activeElement;
  if (!element || !focused || !document.hasFocus()) return;
  if (
    focused === document.body ||
    focused.id === viewElementId ||
    element.contains(focused) ||
    !focused.checkVisibility()
  ) {
    element.focus();
  }
};

const FailedCard = ({
  notice,
  diorama,
  menu,
  browserLink,
  report,
  onRetry,
}: {
  notice: FailedNotice;
  diorama: ShownDiorama;
  menu: ReactNode;
  browserLink: string;
  report: ReactNode;
  onRetry: () => void;
}) => {
  const canOpenLinks = useAtomValue(hostCapabilitiesAtom)?.openLinks !== undefined;
  const host = useAtomValue(hostDetailsAtom);
  const canRetry = retryMayHelp[notice.code];
  const { title, versionId, versionNumber, firstVersionHasThumbnail } = diorama;
  return (
    <>
      <div className={styles.card}>
        <CardThumbnail
          diorama={{ ...diorama, current_version: { id: versionId } }}
          hasThumbnail={firstVersionHasThumbnail}
          className={styles.thumbnail}
        />
        <div className={styles.heading}>
          <div className={styles.titles}>
            <span className={styles.title} title={title}>
              {title}
            </span>
            <span className={styles.version}>Version {versionNumber}</span>
          </div>
          <div className={styles.menu}>{menu}</div>
        </div>
        <div className={styles.body}>
          <p className={styles.problem}>{noticeLines(notice)}</p>
          <div className={styles.actions}>
            {canRetry && (
              <button type="button" className={button({ variant: "primary" })} onClick={onRetry}>
                Try again
              </button>
            )}
            <HostLink
              url={browserLink}
              className={button({ variant: canRetry ? undefined : "primary" })}
            >
              Open in the browser
            </HostLink>
            {report}
          </div>
        </div>
      </div>
      {!canOpenLinks && (
        <p className={styles.strip}>
          If the browser doesn’t open, copy the link:{" "}
          <HostLink url={browserLink} className={styles.link}>
            {browserLink}
          </HostLink>
        </p>
      )}
      {notice.connectorMayHelp === true && (
        <p className={styles.strip}>
          {connectorHint}{" "}
          <HostLink
            url={new URL(`${connectDocsPath}#claude-code`, browserLink).href}
            className={styles.link}
          >
            How to connect
          </HostLink>
        </p>
      )}
      <details className={styles.strip}>
        <summary className={styles.summary}>Technical details</summary>
        <div className={styles.facts}>
          <Facts>
            <Fact label="Code">{notice.code}</Fact>
            <Fact label="Problem">{notice.problem}</Fact>
            <HostFacts host={host} />
          </Facts>
        </div>
      </details>
    </>
  );
};

export const NoticeMessage = ({
  notice,
  ...card
}: { notice: Notice } & Omit<ComponentProps<typeof FailedCard>, "notice">) => (
  <section
    ref={takeLostFocus}
    className={styles.notice}
    aria-label={noticeLines(notice).join(". ")}
    tabIndex={-1}
  >
    {notice.type === "failed" ? (
      <FailedCard notice={notice} {...card} />
    ) : (
      <div className={styles.noAccess}>
        {noticeLines(notice).map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
    )}
  </section>
);
