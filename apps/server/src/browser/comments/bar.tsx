import { Toolbar } from "@base-ui/react/toolbar";
import { Eye, ListIcon, type LucideIcon, MessageCircle } from "lucide-react";

import { css, cx } from "#styled-system/css";
import { button, buttonGroup } from "#styled-system/recipes";

import { iconStyle } from "../../shared/icon.ts";
import { Tooltip } from "../../shared/tooltip.tsx";

import { useComments, useCommentsValue } from "./comments-context.ts";
import { isOpen, listPopoverId } from "./elements.ts";
import {
  listStatusAtom,
  markersShownAtom,
  mayCommentAtom,
  pageFileAtom,
  pickingAtom,
  unresolvedAtom,
} from "./state.ts";

const styles = {
  commentButtonAnchor: css({ anchorName: "--comments-comment-button" }),
  listButtonAnchor: css({ anchorName: "--comments-list-button" }),
  count: css({ minWidth: "[1ch]", fontVariantNumeric: "tabular-nums" }),
};

const ToolbarButton = ({
  label,
  tooltip = label,
  icon: Icon,
  pressed,
  className,
  children,
  ...props
}: Toolbar.Button.Props & {
  label: string;
  tooltip?: string;
  icon: LucideIcon;
  pressed?: boolean;
  className?: string;
}) => (
  <Tooltip label={tooltip}>
    <Toolbar.Button
      className={cx(button({ size: "icon" }), className)}
      aria-label={label}
      aria-pressed={pressed}
      {...props}
    >
      <Icon className={iconStyle} />
      {children}
    </Toolbar.Button>
  </Tooltip>
);

export const CommentsBar = ({ disabled = false }: { disabled?: boolean }) => {
  const { store, elements, composer, pageSender } = useComments();
  const mayComment = useCommentsValue(mayCommentAtom);
  const picking = useCommentsValue(pickingAtom);
  const markersShown = useCommentsValue(markersShownAtom);
  const listed = useCommentsValue(listStatusAtom) === "loaded";
  const unresolvedCount = useCommentsValue(unresolvedAtom).length;
  const pickable = useCommentsValue(pageFileAtom) !== undefined;
  return (
    <Toolbar.Root className={buttonGroup()} aria-label="Comments" disabled={disabled}>
      {mayComment && (
        <ToolbarButton
          label="Comment"
          icon={MessageCircle}
          ref={elements.commentButton}
          className={styles.commentButtonAnchor}
          tooltip={
            pickable
              ? "Comment"
              : "This page can't take comments: it doesn't run the page runtime, as text files don't."
          }
          pressed={picking}
          disabled={!pickable}
          onClick={(event) => {
            if (composer.saving()) return;
            if (isOpen(elements.composer.current)) composer.close();
            // Safari doesn't focus buttons it clicks, and the keys that move the outline come here.
            event.currentTarget.focus();
            // Buttons pressed with Enter or Space report a click without a click count.
            pageSender.setPicking(!store.get(pickingAtom), event.detail === 0);
          }}
        />
      )}
      <ToolbarButton
        label={listed ? `Comments: ${unresolvedCount} open` : "Comments"}
        icon={ListIcon}
        ref={elements.listButton}
        className={styles.listButtonAnchor}
        // As the popover's invoker, the button toggles it: light dismiss ignores clicks on invokers.
        popoverTarget={listPopoverId}
      >
        <span className={styles.count}>{listed && unresolvedCount}</span>
      </ToolbarButton>
      <ToolbarButton
        label="Show markers"
        icon={Eye}
        data-narrow-hidden=""
        pressed={markersShown}
        onClick={() => {
          store.set(markersShownAtom, !markersShown);
        }}
      />
    </Toolbar.Root>
  );
};
