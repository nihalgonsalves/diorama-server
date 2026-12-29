"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Fragment, type ReactNode, useState } from "react";

import { type PageHeight, PageLayout } from "../../shared/page-layout.tsx";
import type { ShellConfig } from "../../shared/shell.ts";
import { CommentsContext } from "../comments/comments-context.ts";

import { createViewer } from "./create-viewer.ts";
import { ViewerActions, ViewerComments } from "./viewer-actions.tsx";
import { ViewerContext } from "./viewer-context.ts";
import { ViewerCrumbs } from "./viewer-crumbs.tsx";
import { Viewer } from "./viewer.tsx";

type OrgFrameProps = { account: ReactNode } & (
  | { height: PageHeight; breadcrumb: ReactNode; children: ReactNode; config?: never }
  | { config: ShellConfig }
);

const useViewerOf = (config: ShellConfig | undefined) => {
  const queryClient = useQueryClient();
  const key = config ? `${config.dioramaId}/${config.shownVersionId}` : "no-viewer";
  const create = () => ({ key, viewer: config && createViewer(config, queryClient) });
  const [current, setCurrent] = useState(create);
  if (current.key === key) return current;
  const next = create();
  setCurrent(next);
  return next;
};

/**
 * Pages that link to each other in the app must render this at their root, so that React keeps the
 * header's element. Safari drops its toolbar's tint if it is replaced after the first click.
 */
export const OrgFrame = (props: OrgFrameProps) => {
  const { config, account } = props;
  const { key, viewer } = useViewerOf(config);
  const shown = config && viewer && { config, viewer };
  const { height, start, center, end, body } = props.config
    ? {
        height: "viewport" as const,
        start: <ViewerCrumbs />,
        center: <ViewerComments />,
        end: <ViewerActions />,
        body: <Viewer />,
      }
    : { height: props.height, start: props.breadcrumb, body: props.children };
  return (
    <ViewerContext value={shown}>
      <CommentsContext value={viewer?.comments}>
        <PageLayout
          height={height}
          start={<Fragment key={key}>{start}</Fragment>}
          center={<Fragment key={key}>{center}</Fragment>}
          end={
            <Fragment key={key}>
              {end}
              {account}
            </Fragment>
          }
        >
          <Fragment key={key}>{body}</Fragment>
        </PageLayout>
      </CommentsContext>
    </ViewerContext>
  );
};
