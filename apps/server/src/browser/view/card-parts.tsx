import { useAtomValue } from "jotai";

import { css, cx } from "#styled-system/css";

import { TitleCard } from "../../shared/title-card.tsx";

import { hostCapabilitiesAtom } from "./state.ts";
import { type PicturedDiorama, Thumbnail } from "./thumbnail.tsx";

export const cardStyles = {
  row: css({ display: "grid", padding: "3" }),
  title: css({ truncate: true, fontSize: "text-md", lineHeight: "text-md", fontWeight: "medium" }),
  meta: css({ color: "text-secondary", fontSize: "text-xs", lineHeight: "text-xs" }),
};

const thumbnailStyle = css({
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
});

export const CardThumbnail = ({
  diorama,
  hasThumbnail,
  className,
}: {
  diorama: PicturedDiorama;
  hasThumbnail: boolean;
  className?: string;
}) => {
  const canCallTools = useAtomValue(hostCapabilitiesAtom)?.serverTools !== undefined;
  const Picture = hasThumbnail && canCallTools ? Thumbnail : TitleCard;
  return <Picture diorama={diorama} className={cx(thumbnailStyle, className)} />;
};
