import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { ErrorMessage } from "../../shared/error-message.tsx";

import { AtomCheckbox } from "./atom-checkbox.tsx";
import { BodyField } from "./body-field.tsx";
import { useComments, useCommentsValue } from "./comments-context.ts";
import { composerAnchorAtom, forwardAtom } from "./state.ts";
import { sharedStyles } from "./styles.ts";
import { anchorTitle } from "./thread-text.ts";
import { useWriteState } from "./writes.ts";

const styles = {
  belowTarget: css({ positionAnchor: "--comments-target", positionArea: "bottom span-right" }),
  aboveCommentButton: css({
    positionAnchor: "--comments-comment-button",
    positionArea: "top span-left",
  }),
  sendToModel: hstack({ gap: "1", marginRight: "auto" }),
};

export const CommentComposer = () => {
  const { elements, composer, composerWrites, canSendToModel } = useComments();
  const anchor = useCommentsValue(composerAnchorAtom);
  const { busy, error } = useWriteState(composerWrites);
  return (
    <form
      ref={elements.composer}
      className={cx(sharedStyles.popover, anchor ? styles.belowTarget : styles.aboveCommentButton)}
      popover="manual"
      aria-label="New comment"
    >
      <h2 className={sharedStyles.popoverHeading}>{anchorTitle(anchor)}</h2>
      <BodyField
        ref={elements.composerText}
        label="Comment"
        placeholder="Add a comment"
        busy={busy}
        onSave={composer.save}
      />
      <ErrorMessage message={error} />
      <div className={sharedStyles.actions}>
        {canSendToModel && (
          <AtomCheckbox
            value={forwardAtom}
            label="Send to the agent"
            className={styles.sendToModel}
          />
        )}
        <button type="button" className={button()} disabled={busy} onClick={composer.cancel}>
          Cancel
        </button>
        <button
          type="button"
          className={button({ variant: "primary" })}
          disabled={busy}
          onClick={composer.save}
        >
          Comment
        </button>
      </div>
    </form>
  );
};
