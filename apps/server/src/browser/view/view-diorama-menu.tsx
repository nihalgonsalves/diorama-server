import type { Role } from "@diorama-server/core/auth/roles";
import { openPath } from "@diorama-server/core/content/content-hosts";
import { orgSlugIn } from "@diorama-server/core/orgs/org-paths";
import { type TypeId, uuidFromTypeId } from "@diorama-server/core/type-ids";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { useState } from "react";

import { downloadPath } from "../../shared/downloads.ts";
import { shareHash } from "../../shared/share-hash.ts";
import type { Authorship, ModelText } from "../../shared/untrusted.ts";
import { type DioramaDetails, DioramaMenu } from "../diorama-menu/diorama-menu.tsx";
import { type Destination, MoveDialog } from "../spaces/move-dialog.tsx";
import type { VersionChoice } from "../versions.ts";

import { viewApi } from "./app.ts";
import { cachedDioramaList, reloadDioramaLists } from "./diorama-list-query.ts";
import { openThroughHost } from "./host-refusal.tsx";
import {
  listSummary,
  spaceForModel,
  titleForModel,
  updateListContext,
  updatePageContext,
} from "./model-context.ts";
import { OpenInBrowser } from "./open-in-browser.tsx";
import {
  hostCapabilitiesAtom,
  listSearchAtom,
  screenAtom,
  type ShownDiorama,
  shownDiorama,
  viewStore,
} from "./state.ts";

const movesInBrowser =
  "This app can’t move this diorama from chat. You can move it in the browser.";

export const ViewDioramaMenu = ({
  id,
  role,
  owner,
  inSpace,
  url,
  moveUrl,
  versionId,
  title,
  authorship,
  description,
  pinned,
  archived,
  versionChoice,
  onMenuOrDialogOpenChange,
}: {
  id: TypeId<"dio">;
  role: Role;
  owner: string;
  inSpace: boolean;
  url: string;
  moveUrl: string | undefined;
  versionId: TypeId<"ver">;
  title: string;
  authorship: Authorship;
  description: string | undefined;
  pinned: boolean;
  archived: boolean;
  versionChoice?: VersionChoice | undefined;
  onMenuOrDialogOpenChange?: ((isOpen: boolean) => void) | undefined;
}) => {
  const queryClient = useQueryClient();
  const canOpenLinks = useAtomValue(hostCapabilitiesAtom)?.openLinks !== undefined;
  const orgSlug = orgSlugIn(new URL(url).pathname);
  const titled = titleForModel({ id, title, authorship });
  const tellListedModel = (change: readonly ModelText[]) => {
    const search = viewStore.get(listSearchAtom);
    const listed = search && cachedDioramaList(queryClient, search);
    updateListContext(
      listed === undefined ? change : [...change, "\n", ...listSummary(listed)],
    ).catch(console.error);
  };

  const [isMoving, setIsMoving] = useState(false);
  const showMoved = async ({ to, name, movedTo }: Destination) => {
    const screen = viewStore.get(screenAtom);
    if (screen.kind === "diorama" && screen.diorama.id === id) {
      viewStore.set(screenAtom, {
        kind: "diorama",
        diorama: { ...screen.diorama, ...movedTo, role: "manager" },
      });
    }
    await reloadDioramaLists(queryClient);
    if (screen.kind === "list" && to.type === "space") {
      tellListedModel([
        "The person moved ",
        ...titled,
        " to ",
        ...spaceForModel({ id: to.space_id, name }),
        " in the view.",
      ]);
    }
  };

  const deletion = useMutation({
    mutationFn: async () => viewApi.dioramas.remove.call({ diorama_id: id }),
    onSuccess: async () => {
      const deleted = ["The person deleted ", ...titled, " in the view."];
      const search = viewStore.get(listSearchAtom);
      if (search === undefined) {
        viewStore.set(screenAtom, { kind: "status", message: `Deleted “${title}”.` });
        updatePageContext(deleted).catch(console.error);
        return;
      }
      await reloadDioramaLists(queryClient);
      viewStore.set(screenAtom, { kind: "list", tellModel: false });
      tellListedModel(deleted);
    },
  });

  const update = useMutation({
    mutationFn: async (details: DioramaDetails) =>
      (await viewApi.dioramas.updateDetails.call({ diorama_id: id, ...details })).diorama,
    onSuccess: async (diorama) => {
      await reloadDioramaLists(queryClient);
      const screen = viewStore.get(screenAtom);
      if (screen.kind === "diorama" && screen.diorama.id === id) {
        viewStore.set(screenAtom, {
          kind: "diorama",
          diorama: shownDiorama(diorama, "edit"),
        });
        return;
      }
      tellListedModel([
        "The person changed the title or description of ",
        ...titled,
        ` in the view, publishing version ${diorama.current_version.number}.`,
      ]);
    },
  });

  const duplication = useMutation({
    mutationFn: async (details: DioramaDetails) =>
      (
        await viewApi.dioramas.duplicate.call({
          diorama_id: id,
          version_id: versionId,
          ...details,
        })
      ).diorama,
    onSuccess: async (copy) => {
      await reloadDioramaLists(queryClient);
      const screen = viewStore.get(screenAtom);
      if (screen.kind === "diorama" && screen.diorama.id === id) {
        viewStore.set(screenAtom, {
          kind: "diorama",
          diorama: shownDiorama(copy, "person"),
        });
        return;
      }
      tellListedModel([
        "The person duplicated ",
        ...titled,
        " in the view as ",
        ...titleForModel({ id: copy.id, title: copy.title, authorship: copy.current_version }),
        ".",
      ]);
    },
  });

  const showToggled = async (
    change: Partial<Pick<ShownDiorama, "pinned" | "archived">>,
    told: string,
  ) => {
    const screen = viewStore.get(screenAtom);
    if (screen.kind === "diorama" && screen.diorama.id === id) {
      viewStore.set(screenAtom, { kind: "diorama", diorama: { ...screen.diorama, ...change } });
    }
    await reloadDioramaLists(queryClient);
    if (screen.kind === "list")
      tellListedModel([`The person ${told} `, ...titled, " in the view."]);
  };

  const pinning = useMutation({
    mutationFn: async (pin: boolean) => viewApi.dioramas.pin.call({ diorama_id: id, pinned: pin }),
    onSuccess: async (_, pin) => showToggled({ pinned: pin }, pin ? "pinned" : "unpinned"),
  });

  const archiving = useMutation({
    mutationFn: async (archive: boolean) =>
      viewApi.dioramas.setArchived.call({ diorama_id: id, archived: archive }),
    onSuccess: async (_, archive) =>
      showToggled({ archived: archive }, archive ? "archived" : "unarchived"),
  });

  return (
    <>
      <DioramaMenu
        role={role}
        owner={owner}
        inSpace={inSpace}
        title={title}
        description={description}
        pinned={pinned}
        archived={archived}
        archiving={archiving}
        deletion={deletion}
        update={update}
        duplication={duplication}
        pinning={pinning}
        versionChoice={versionChoice}
        onMenuOrDialogOpenChange={onMenuOrDialogOpenChange}
        share={
          canOpenLinks
            ? {
                label: "Share in the browser…",
                onClick: () => {
                  openThroughHost(`${url}${shareHash}`);
                },
              }
            : undefined
        }
        move={
          moveUrl === undefined
            ? undefined
            : inSpace
              ? canOpenLinks
                ? {
                    label: "Move in the browser…",
                    onClick: () => {
                      openThroughHost(moveUrl);
                    },
                  }
                : undefined
              : {
                  label: "Move to…",
                  onClick: () => {
                    setIsMoving(true);
                  },
                }
        }
        isCallerDialogOpen={isMoving}
        openCurrentVersion={
          canOpenLinks
            ? {
                open: () => {
                  const link = new URL(openPath(uuidFromTypeId(id)), url).href;
                  openThroughHost(link);
                },
              }
            : undefined
        }
        // The view's frame can't download: the person's browser does, signed in there.
        download={
          canOpenLinks && orgSlug !== undefined
            ? {
                open: () => {
                  const link = new URL(downloadPath(orgSlug, id, versionId), url).href;
                  openThroughHost(link, "download");
                },
              }
            : undefined
        }
      />
      {isMoving && moveUrl !== undefined && (
        <MoveDialog
          moving={viewApi.moving}
          dioramaId={id}
          title={title}
          orgSlug={orgSlug ?? ""}
          noSpaces="You can’t use any spaces yet. Create one in the browser."
          needsBrowser={
            <>
              <p>{movesInBrowser}</p>
              <OpenInBrowser url={moveUrl} />
            </>
          }
          onMoved={(destination) => {
            showMoved(destination).catch(console.error);
          }}
          onClose={() => {
            setIsMoving(false);
          }}
        />
      )}
    </>
  );
};
