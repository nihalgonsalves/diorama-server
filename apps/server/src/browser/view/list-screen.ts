import { useEffect } from "react";

import { css } from "#styled-system/css";

import { stableScrollbar } from "../../shared/scrollbar.ts";

import { fixedHeight } from "./host-document.ts";
import { showListContext } from "./model-context.ts";

export const listScreenStyle = css({
  padding: "3",
  [fixedHeight]: { flex: "1", minHeight: "0", overflow: "auto", ...stableScrollbar },
});

export const useListContext = () => {
  useEffect(() => {
    showListContext(true).catch(console.error);
    return () => {
      showListContext(false).catch(console.error);
    };
  }, []);
};
