"use client";

import { roleAllows } from "@diorama-server/core/auth/diorama-actions";
import type { Role } from "@diorama-server/core/auth/roles";
import { openPath } from "@diorama-server/core/content/content-hosts";
import type { Visibility } from "@diorama-server/core/dioramas/diorama-store";
import { orgPath, spacesPath, viewerPath } from "@diorama-server/core/orgs/org-paths";
import { type TypeId, uuidFromTypeId } from "@diorama-server/core/type-ids";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useRouter } from "waku/router/client";

import { downloadPath } from "../../shared/downloads.ts";
import { thumbnailPath } from "../../shared/thumbnails.ts";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { orpc } from "../api-client.ts";
import { copyAppLink } from "../clipboard.ts";
import { installMethod, installWebApp, type ManualInstallMethod } from "../install-web-app.ts";
import { refusalReason } from "../refusal-reason.ts";
import { ProposalDialog } from "../sharing/proposal-dialog.tsx";
import { ShareDialog } from "../sharing/share-dialog.tsx";
import { UserDataDialog } from "../sharing/user-data-dialog.tsx";
import { setLinkedDialog, useLinkedDialog, useLinkedProposal } from "../shell/shell-url.ts";
import type { MovedTo } from "../spaces/move-destinations.tsx";
import { MoveDialog } from "../spaces/move-dialog.tsx";
import { StepsDialog } from "../steps-dialog.tsx";
import { notify } from "../toasts.tsx";
import { useRefreshUnlessLive } from "../use-refresh-unless-live.ts";
import { linkedVersionId, type VersionChoice } from "../versions.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { type DioramaDetails, DioramaMenu, type EditedDetails } from "./diorama-menu.tsx";
import { installSteps } from "./install-steps.ts";

export type Toggled = { pinned?: boolean; archived?: boolean } & Partial<MovedTo>;

export const AppDioramaMenu = ({
  orgSlug,
  homeOrgSlug,
  id,
  role,
  owner,
  inSpace,
  hasSpaces,
  visibility,
  sharedWithYou,
  versionId,
  title,
  description,
  hasThumbnail,
  pinned,
  archived,
  place,
  onToggled,
  onMenuOrDialogOpenChange,
  versionChoice,
}: {
  orgSlug: string;
  homeOrgSlug: string;
  id: TypeId<"dio">;
  role: Role;
  owner: string;
  inSpace: boolean;
  hasSpaces: boolean;
  visibility: Visibility;
  sharedWithYou: boolean;
  versionId?: TypeId<"ver"> | undefined;
  title: string;
  description: string | undefined;
  hasThumbnail: boolean;
  pinned: boolean;
  archived: boolean;
  place: "shell" | "index";
  onToggled?: (change: Toggled) => void;
  onMenuOrDialogOpenChange?: ((isOpen: boolean) => void) | undefined;
  versionChoice?: VersionChoice | undefined;
}) => {
  const router = useRouter();
  const linkedDialog = useLinkedDialog();
  const linkedProposal = useLinkedProposal();
  const [dialogHere, setDialogHere] = useState<"share" | "move">();
  const [showsUserData, setShowsUserData] = useState(false);
  const inShell = place === "shell";
  const dialog = inShell ? linkedDialog : dialogHere;
  const sharing = dialog === "share" && roleAllows(role, "share");
  const moving = dialog === "move" && hasSpaces && roleAllows(role, "move");
  const proposalId = inShell ? linkedProposal : undefined;
  const setDialog = inShell ? setLinkedDialog : setDialogHere;
  const closeDialog = () => {
    setDialog(undefined);
  };
  const refreshUnlessLive = useRefreshUnlessLive();
  const unmounted = useRef(false);
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
    };
  }, []);
  // Not awaited: a failed navigation isn't a failed change.
  const open = (to: string) => {
    router.push(to).catch(console.error);
  };
  const leaveOrRefresh = () => {
    if (inShell) open(orgPath(homeOrgSlug));
    else refreshUnlessLive();
  };
  // A refresh of the shell could move it to a newer version, losing unsaved work in its page.
  const showToggled = (change: Toggled) => {
    if (onToggled && !unmounted.current) onToggled(change);
    else refreshUnlessLive();
  };
  const deletion = useMutation({
    mutationFn: async () => orpc.dioramas.remove.call({ diorama_id: id }),
    onSuccess: () => {
      leaveOrRefresh();
      const undo = () => {
        orpc.dioramas.restore.call({ diorama_id: id }).then(
          () => {
            refreshUnlessLive();
          },
          () => {
            notify(`“${title}” couldn’t be restored.`, { type: "error" });
          },
        );
      };
      notify(`Deleted “${title}”.`, { action: { label: "Undo", onClick: undo } });
    },
    onError: (error) => {
      notify(refusalReason(error) ?? `“${title}” couldn’t be deleted.`, { type: "error" });
    },
  });
  const leaving = useMutation({
    mutationFn: async () => orpc.sharing.leave.call({ diorama_id: id }),
    onSuccess: () => {
      notify(`You left “${title}”.`);
      leaveOrRefresh();
    },
  });
  const update = useMutation({
    mutationFn: async (details: EditedDetails) =>
      orpc.dioramas.updateDetails.call({ diorama_id: id, ...details }),
    onSuccess: () => {
      // The shell moves to the new version itself, unless its page has unsaved work.
      if (!inShell) refreshUnlessLive();
    },
  });
  const duplication = useMutation({
    mutationFn: async (details: DioramaDetails) =>
      orpc.dioramas.duplicate.call({ diorama_id: id, version_id: versionId, ...details }),
    onSuccess: ({ diorama: copy }) => {
      if (inShell) open(viewerPath(homeOrgSlug, copy.id));
      else refreshUnlessLive();
    },
  });
  const pinning = useMutation({
    mutationFn: async (pin: boolean) => orpc.dioramas.pin.call({ diorama_id: id, pinned: pin }),
    onSuccess: (_, pin) => {
      showToggled({ pinned: pin });
    },
  });
  const installation = useMutation({
    mutationFn: async () => {
      const { manifest_url } = await orpc.dioramas.beginInstalling.call({ diorama_id: id });
      await installWebApp(manifest_url);
    },
    onError: (error) => {
      console.error(error);
      notify(`“${title}” couldn’t be installed. Try again.`, { type: "error" });
    },
  });
  const method = useIsHydrated() ? installMethod() : "unavailable";
  const [stepsShown, setStepsShown] = useState<ManualInstallMethod>();
  const installItem =
    method === "unavailable"
      ? undefined
      : {
          isPending: installation.isPending,
          onClick: () => {
            if (method === "prompt") installation.mutate();
            else setStepsShown(method);
          },
        };
  const openUrl = openPath(uuidFromTypeId(id));
  const setArchived = async (archive: boolean) =>
    orpc.dioramas.setArchived.call({ diorama_id: id, archived: archive });
  const archiving = useMutation({
    mutationFn: setArchived,
    onSuccess: (_, archive) => {
      // Not through the mutation: the card, and this menu, may be gone by then.
      const undo = () => {
        setArchived(!archive).then(
          () => {
            showToggled({ archived: !archive });
          },
          () => {
            notify(`“${title}” couldn’t be ${archive ? "unarchived" : "archived"}.`, {
              type: "error",
            });
          },
        );
      };
      notify(`${archive ? "Archived" : "Unarchived"} “${title}”.`, {
        action: { label: "Undo", onClick: undo },
      });
      showToggled({ archived: archive });
    },
  });
  return (
    <>
      <DioramaMenu
        role={role}
        owner={owner}
        inSpace={inSpace}
        share={{
          label: "Share…",
          onClick: () => {
            setDialog("share");
          },
        }}
        move={
          hasSpaces
            ? {
                label: "Move to…",
                onClick: () => {
                  setDialog("move");
                },
              }
            : undefined
        }
        showUserData={() => {
          setShowsUserData(true);
        }}
        leave={
          sharedWithYou && role !== "manager"
            ? {
                mutation: leaving,
                note:
                  visibility === "everyone" && orgSlug === homeOrgSlug
                    ? "You lose the role that the owner gave you directly. You keep the access that everyone in your organisation has."
                    : "You can’t open it any more, unless its owner shares it with you again.",
              }
            : undefined
        }
        title={title}
        description={description}
        thumbnail={{
          current:
            hasThumbnail && versionId !== undefined ? thumbnailPath(id, versionId) : undefined,
        }}
        pinned={pinned}
        archived={archived}
        archiving={archiving}
        deletion={deletion}
        undoable
        update={update}
        duplication={duplication}
        pinning={pinning}
        versionChoice={versionChoice}
        isCallerDialogOpen={sharing || moving || showsUserData || stepsShown !== undefined}
        onMenuOrDialogOpenChange={onMenuOrDialogOpenChange}
        copyLink={() => {
          copyAppLink(viewerPath(orgSlug, id, linkedVersionId(versionChoice)));
        }}
        installation={installItem}
        openCurrentVersion={{ href: openUrl }}
        download={
          versionId === undefined ? undefined : { href: downloadPath(orgSlug, id, versionId) }
        }
      />
      {stepsShown !== undefined && (
        <StepsDialog
          title={`Install “${title}”`}
          steps={installSteps(stepsShown, openUrl)}
          onClose={() => {
            setStepsShown(undefined);
          }}
        />
      )}
      {moving && (
        <MoveDialog
          moving={orpc.moving}
          dioramaId={id}
          title={title}
          orgSlug={homeOrgSlug}
          noSpaces={
            <>
              You can’t use any spaces yet. Create one in{" "}
              <Link to={spacesPath(homeOrgSlug)}>Spaces</Link>.
            </>
          }
          onMoved={({ name, path, movedTo }) => {
            notify(`Moved “${withVisibleCharacters(title)}” to ${name}.`, {
              action: {
                label: "Open",
                onClick: () => {
                  open(path);
                },
              },
            });
            showToggled(movedTo);
          }}
          onClose={closeDialog}
        />
      )}
      {showsUserData && (
        <UserDataDialog
          dioramaId={id}
          title={title}
          onClose={() => {
            setShowsUserData(false);
          }}
        />
      )}
      {sharing && proposalId !== undefined && (
        <ProposalDialog
          key={proposalId}
          dioramaId={id}
          proposalId={proposalId}
          title={title}
          onClose={closeDialog}
          onOpenSettings={() => {
            setDialog("share");
          }}
        />
      )}
      {sharing && proposalId === undefined && (
        <ShareDialog
          dioramaId={id}
          title={title}
          linkPath={viewerPath(orgSlug, id)}
          onClose={closeDialog}
        />
      )}
    </>
  );
};
