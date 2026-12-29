import { type ReactNode, ViewTransition } from "react";

import { css } from "#styled-system/css";

import type { ListLayout } from "../../shared/list-layout.ts";

const listStyle = css({
  // A transition paints above the whole page, so the list would cover what is open over it.
  ":root:has([data-open]:is([role=menu], [role=dialog], [role=alertdialog])) &": {
    viewTransitionName: "none!",
  },
});

export const ListTransition = ({
  layout,
  children,
}: {
  layout: ListLayout;
  children: ReactNode;
}) => (
  <ViewTransition name="diorama-list" default="none" update="auto">
    <div data-layout={layout} className={listStyle}>
      {children}
    </div>
  </ViewTransition>
);
