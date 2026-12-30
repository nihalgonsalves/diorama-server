import { css, cx } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import { noticeStyle } from "../shared/notice.ts";

export type HeldReload = { reload: () => void };

export const AccessEndedNotice = ({
  held,
  onDismiss,
}: {
  held: HeldReload | undefined;
  onDismiss: () => void;
}) =>
  held && (
    <output className={cx(noticeStyle, css({ alignItems: "center", flexWrap: "wrap" }))}>
      Reload to keep using this page. Its access needs renewing.
      <button
        type="button"
        className={button()}
        onClick={() => {
          onDismiss();
          held.reload();
        }}
      >
        Reload
      </button>
      <button type="button" className={button()} onClick={onDismiss}>
        Not now
      </button>
    </output>
  );
