import { withoutQuotes } from "@diorama-server/core/auth/display-names";
import { Box, Pin, UserRound } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import type { z } from "zod";

import { css, cx } from "#styled-system/css";

import type { dioramaSummarySchema } from "./diorama-tools.ts";
import { focusRing } from "./focus-ring.ts";
import { iconStyle, inlineIconStyle } from "./icon.ts";
import { pillStyle } from "./pill.ts";
import { timeAgo } from "./time-ago.ts";
import { TitleCard } from "./title-card.tsx";

export type DioramaCard = z.infer<typeof dioramaSummarySchema>;

export type ThumbnailProps = { diorama: DioramaCard; className: string };

export type GridLinkProps = {
  diorama: DioramaCard;
  className: string;
  children: ReactNode;
};

const styles = {
  grid: css({
    display: "grid",
    gridTemplateColumns: "[repeat(auto-fill, minmax(min(16rem, 100%), 1fr))]",
    gap: "3",
    padding: "0",
    listStyle: "none",
    "[data-paged] &": { gridTemplateColumns: "[repeat(2, minmax(0, 1fr))]" },
    "[data-layout=list] &": {
      display: "flex",
      flexDirection: "column",
      gap: "0",
      overflow: "hidden",
      borderWidth: "regular",
      borderStyle: "solid",
      borderColor: "border-secondary",
      borderRadius: "lg",
    },
  }),
  cell: css({
    position: "relative",
    "[data-layout=list] &": {
      display: "flex",
      alignItems: "center",
      paddingInlineEnd: "2",
      _hover: { background: "background-secondary" },
      "&:not(:last-child)": {
        borderBottomWidth: "regular",
        borderBottomStyle: "solid",
        borderBottomColor: "border-secondary",
      },
    },
  }),
  // Over the card's thumbnail, outside its link: a button can't be inside one.
  menu: css({
    position: "absolute",
    top: "2",
    right: "2",
    opacity: "[0]",
    "li:is(:hover, :focus-within) > &": { opacity: "[1]" },
    "&:has([data-popup-open])": { opacity: "[1]" },
    "@media (hover: none)": { opacity: "[1]" },
    "& > button": {
      background: "background-primary",
      boxShadow: "sm",
      _hover: { background: "background-secondary" },
    },
    "[data-layout=list] &": { position: "static" },
  }),
  card: css({
    display: "grid",
    gridTemplateColumns: "[minmax(0, 1fr)]",
    gridTemplateRows: "[auto 1fr]",
    height: "full",
    overflow: "hidden",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-secondary",
    borderRadius: "lg",
    background: "background-primary",
    boxShadow: "sm",
    color: "inherit",
    textDecoration: "none",
    _hover: { borderColor: "border-primary", background: "background-secondary" },
    _focusVisible: focusRing,
    "[data-layout=list] &": {
      flex: "1",
      minWidth: "0",
      gridTemplateColumns: "[auto minmax(0, 1fr) auto]",
      gridTemplateRows: "[auto auto]",
      gridTemplateAreas: '["thumbnail title meta" "thumbnail description meta"]',
      alignItems: "center",
      columnGap: "3",
      paddingBlock: "2",
      paddingInline: "3",
      borderStyle: "none",
      borderRadius: "[0]",
      background: "[transparent]",
      boxShadow: "[none]",
      _hover: { background: "[transparent]" },
    },
  }),
  // The frame sets the box, so an image that fails to load can't resize the card.
  thumbnailFrame: css({
    display: "grid",
    aspectRatio: "[1200 / 630]",
    overflow: "hidden",
    background: "background-secondary",
    borderBottomWidth: "regular",
    borderBottomStyle: "solid",
    borderBottomColor: "border-secondary",
    "[data-layout=list] &": {
      gridArea: "thumbnail",
      height: "8",
      // Sized by its height and aspect ratio alone: an image's own width would widen the column.
      contain: "size",
      borderWidth: "regular",
      borderStyle: "solid",
      borderColor: "border-secondary",
      borderRadius: "sm",
    },
  }),
  thumbnail: css({ width: "full", height: "full", objectFit: "cover" }),
  details: css({
    display: "flex",
    flexDirection: "column",
    gap: "1",
    padding: "4",
    "[data-layout=list] &": { display: "contents" },
  }),
  // One line whether or not there is a description, so every card's text is as tall.
  description: css({
    truncate: true,
    minHeight: "[token(lineHeights.text-sm)]",
    color: "text-secondary",
    fontSize: "text-sm",
    lineHeight: "text-sm",
    "[data-layout=list] &": { gridArea: "description" },
  }),
  title: css({
    truncate: true,
    fontSize: "text-md",
    lineHeight: "text-md",
    fontWeight: "medium",
    "[data-layout=list] &": { gridArea: "title" },
  }),
  pinnedLabel: css({ srOnly: true }),
  pinnedIcon: cx(
    iconStyle,
    css({
      display: "inline",
      verticalAlign: "text-bottom",
      marginInlineEnd: "1",
      color: "text-secondary",
    }),
  ),
  meta: css({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: "2",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
    "[data-layout=list] &": {
      gridArea: "meta",
      flexWrap: "nowrap",
      whiteSpace: "nowrap",
      _narrow: { display: "none" },
    },
  }),
  owner: cx(pillStyle, css({ maxWidth: "full", truncate: true })),
  ownerKind: css({ srOnly: true }),
  pinned: css({ marginBottom: "6" }),
  heading: css({
    marginTop: "0",
    marginBottom: "3",
    fontSize: "text-sm",
    lineHeight: "text-sm",
    fontWeight: "semibold",
    color: "text-secondary",
  }),
};

const OwnerChip = ({ diorama }: { diorama: DioramaCard }) => {
  const inSpace = diorama.space_id !== undefined;
  const Icon = inSpace ? Box : UserRound;
  return (
    <span className={styles.owner}>
      <Icon className={inlineIconStyle} aria-hidden="true" />
      <span className={styles.ownerKind}>{inSpace ? "Space: " : "Owner: "}</span>
      <bdi>{withoutQuotes(diorama.owner)}</bdi>
    </span>
  );
};

export const DioramaGrid = ({
  dioramas,
  pinned,
  markPinned = false,
  showOwners = true,
  empty,
  now,
  renderLink,
  renderMenu,
  Thumbnail,
}: {
  dioramas: DioramaCard[];
  pinned?: DioramaCard[] | undefined;
  markPinned?: boolean;
  showOwners?: boolean;
  empty: ReactNode;
  now: Temporal.Instant;
  renderLink: (props: GridLinkProps) => ReactNode;
  renderMenu?: ((diorama: DioramaCard) => ReactNode) | undefined;
  Thumbnail: ComponentType<ThumbnailProps>;
}) => {
  const hasPinned = pinned !== undefined && pinned.length > 0;
  if (dioramas.length === 0 && !hasPinned) {
    return <>{empty}</>;
  }
  const grid = (cards: DioramaCard[]) => (
    <ul className={styles.grid}>
      {cards.map((diorama) => (
        <li key={diorama.id} className={styles.cell}>
          {renderLink({
            diorama,
            className: styles.card,
            children: (
              <>
                <span className={styles.thumbnailFrame}>
                  {diorama.has_thumbnail ? (
                    <Thumbnail diorama={diorama} className={styles.thumbnail} />
                  ) : (
                    <TitleCard diorama={diorama} className={styles.thumbnail} />
                  )}
                </span>
                <span className={styles.details}>
                  <span className={styles.title}>
                    {markPinned && diorama.pinned && (
                      <>
                        <Pin aria-hidden className={styles.pinnedIcon} />
                        <span className={styles.pinnedLabel}>Pinned: </span>
                      </>
                    )}
                    {diorama.title}
                  </span>
                  <span className={styles.description}>{diorama.description}</span>
                  <span className={styles.meta}>
                    {showOwners && diorama.role !== "owner" && <OwnerChip diorama={diorama} />}
                    <span>
                      Version {diorama.current_version.number} · updated{" "}
                      <time dateTime={diorama.updated_at}>{timeAgo(diorama.updated_at, now)}</time>
                    </span>
                  </span>
                </span>
              </>
            ),
          })}
          {renderMenu && <div className={styles.menu}>{renderMenu(diorama)}</div>}
        </li>
      ))}
    </ul>
  );
  return (
    <>
      {hasPinned && (
        <section aria-label="Pinned" className={styles.pinned}>
          <h2 className={styles.heading}>Pinned</h2>
          {grid(pinned)}
        </section>
      )}
      {hasPinned && dioramas.length > 0 && <h2 className={styles.heading}>Recently updated</h2>}
      {dioramas.length > 0 && grid(dioramas)}
    </>
  );
};
