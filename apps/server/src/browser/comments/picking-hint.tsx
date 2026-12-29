import { css } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";

import { useCommentsValue } from "./comments-context.ts";
import { pickingHints } from "./picking-text.ts";
import { announcementAtom, pickingAtom } from "./state.ts";

const styles = {
  announcement: css({ srOnly: true }),
  pickingHint: hstack({
    position: "absolute",
    bottom: "3",
    left: "[50%]",
    translate: "[-50% 0]",
    flexWrap: "wrap",
    justify: "center",
    columnGap: "3",
    rowGap: "1",
    width: "max-content",
    maxWidth: "[calc(100% - var(--space-6))]",
    paddingBlock: "1",
    paddingInline: "2",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-primary",
    borderRadius: "lg",
    background: "background-primary",
    boxShadow: "sm",
    color: "text-secondary",
    fontSize: "text-xs",
    pointerEvents: "none",
    _hidden: { display: "none" },
  }),
  pickingHintKeys: hstack({ gap: "1", whiteSpace: "nowrap" }),
  key: css({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: "4",
    paddingBlock: "0.5",
    paddingInline: "1",
    borderRadius: "sm",
    background: "background-secondary",
    color: "text-secondary",
    fontFamily: "sans",
    fontSize: "text-xs",
    fontWeight: "medium",
    userSelect: "none",
  }),
};

/** Keys for sighted viewers, and a live region that reads them and each target out. */
export const PickingHint = () => {
  const picking = useCommentsValue(pickingAtom);
  return (
    <>
      <p className={styles.announcement} aria-live="polite">
        {useCommentsValue(announcementAtom)}
      </p>
      <p className={styles.pickingHint} hidden={!picking} aria-hidden>
        {picking &&
          pickingHints().map(({ keys, does }) => (
            <span key={does} className={styles.pickingHintKeys}>
              {keys.map((key) => (
                <kbd key={key} className={styles.key}>
                  {key}
                </kbd>
              ))}
              {does}
            </span>
          ))}
      </p>
    </>
  );
};
