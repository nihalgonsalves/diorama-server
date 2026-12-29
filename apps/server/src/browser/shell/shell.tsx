"use client";

import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";

import type { ShellConfig } from "../../shared/shell.ts";
import { TopBar } from "../../shared/top-bar.tsx";
import { CommentsContext } from "../comments/comments-context.ts";

import { createViewer } from "./create-viewer.ts";
import { ViewerActions, ViewerComments } from "./viewer-actions.tsx";
import { ViewerContext } from "./viewer-context.ts";
import { ViewerCrumbs } from "./viewer-crumbs.tsx";
import { Viewer } from "./viewer.tsx";

export const Shell = ({ config, account }: { config: ShellConfig; account: ReactNode }) => {
  const queryClient = useQueryClient();
  const [viewer] = useState(() => createViewer(config, queryClient));
  return (
    <ViewerContext value={{ viewer, config }}>
      <CommentsContext value={viewer.comments}>
        <TopBar
          start={<ViewerCrumbs />}
          center={<ViewerComments />}
          end={
            <>
              <ViewerActions />
              {account}
            </>
          }
        />
        <Viewer />
      </CommentsContext>
    </ViewerContext>
  );
};
