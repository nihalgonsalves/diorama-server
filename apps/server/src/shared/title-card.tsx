import { FileText } from "lucide-react";

import { css } from "#styled-system/css";

import type { DioramaSummary } from "./diorama-tools.ts";

const styles = {
  // Not `inline-size`: long text must not make the thumbnail's box taller.
  backdrop: css({
    display: "grid",
    containerType: "size",
    width: "full",
    height: "full",
    overflow: "hidden",
    background: "background-tertiary",
    "[data-layout=list] &": { placeItems: "center", background: "background-secondary" },
  }),
  icon: css({
    display: "none",
    width: "4",
    height: "4",
    color: "text-tertiary",
    "[data-layout=list] &": { display: "block" },
  }),
  page: css({
    display: "flex",
    flexDirection: "column",
    gap: "1",
    marginTop: "4",
    marginInline: "6",
    paddingTop: "3",
    paddingInline: "4",
    overflow: "hidden",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-primary",
    borderBottomStyle: "none",
    borderTopRadius: "md",
    background: "background-primary",
    overflowWrap: "anywhere",
    "[data-layout=list] &": { display: "none" },
    "@container (width < 15rem)": {
      marginTop: "3",
      marginInline: "4",
      paddingTop: "2",
      paddingInline: "2",
    },
  }),
  title: css({
    flexShrink: "0",
    lineClamp: "2",
    color: "text-primary",
    fontSize: "text-md",
    lineHeight: "text-md",
    fontWeight: "medium",
    "@container (width < 15rem)": { fontSize: "text-sm", lineHeight: "text-sm" },
  }),
  description: css({
    flexShrink: "0",
    lineClamp: "2",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
    "@container (width >= 18rem)": { lineClamp: "3" },
    "@container (width < 15rem)": { display: "none" },
  }),
};

export const TitleCard = ({
  diorama: { title, description },
  className,
}: {
  diorama: Pick<DioramaSummary, "title" | "description">;
  className: string;
}) => (
  <span aria-hidden className={className}>
    <span className={styles.backdrop}>
      <FileText strokeWidth={1.5} className={styles.icon} />
      <span className={styles.page}>
        <span className={styles.title}>{title}</span>
        {description !== undefined && <span className={styles.description}>{description}</span>}
      </span>
    </span>
  </span>
);
