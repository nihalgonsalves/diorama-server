import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import { roleAllows } from "@diorama-server/core/auth/diorama-actions";
import type { Role } from "@diorama-server/core/auth/roles";
import { pageDetailCharacterLimits } from "@diorama-server/core/dioramas/diorama-limits";
import { ORPCError } from "@orpc/client";
import { useMutation, type UseMutationResult } from "@tanstack/react-query";
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronRight,
  Copy,
  Database,
  Download,
  Ellipsis,
  ExternalLink,
  FolderInput,
  History,
  Link2,
  LogOut,
  MonitorDown,
  Pencil,
  Pin,
  PinOff,
  Trash2,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import { type KeyboardEvent, use, useEffect, useEffectEvent, useId, useState } from "react";
import type { z } from "zod";

import { css, cx } from "#styled-system/css";
import { vstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { dialogStyles } from "../../shared/dialog.ts";
import type { dioramaDetailsSchema, updateDetailsInputSchema } from "../../shared/diorama-tools.ts";
import { ErrorMessage } from "../../shared/error-message.tsx";
import { iconStyle } from "../../shared/icon.ts";
import { MenuCollisionContext } from "../../shared/menu-collision.ts";
import { menuStyles } from "../../shared/menu.ts";
import { TextField } from "../../shared/text-field.tsx";
import { timeAgo } from "../../shared/time-ago.ts";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { ConfirmDialog } from "../confirm-dialog.tsx";
import { refusalReason } from "../refusal-reason.ts";
import { isBehindLatest, type VersionChoice, type VersionSubmenuChoice } from "../versions.ts";

import { ThumbnailField } from "./thumbnail-field.tsx";
import { thumbnailFromFile } from "./thumbnail-from-file.ts";

const styles = {
  ...menuStyles,
  ...dialogStyles,
  access: css({
    maxWidth: "[20rem]",
    paddingBlock: "1",
    paddingInline: "3",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
    overflowWrap: "anywhere",
  }),
  danger: css({ color: "text-danger" }),
  label: vstack({ alignItems: "flex-start", gap: "0" }),
  hint: css({ color: "text-tertiary", fontSize: "text-xs", lineHeight: "text-xs" }),
  versions: css({ maxHeight: "[20rem]", overflowY: "auto" }),
  fields: vstack({ alignItems: "stretch", gap: "3" }),
};

export type DioramaDetails = z.output<typeof dioramaDetailsSchema>;
export type EditedDetails = Omit<z.input<typeof updateDetailsInputSchema>, "diorama_id">;
type EditableThumbnail = { current: string | undefined };

const VersionSubmenu = ({ versions, shownId, onPick }: VersionSubmenuChoice) => {
  const now = Temporal.Now.instant();
  return (
    <Menu.SubmenuRoot>
      <Menu.SubmenuTrigger className={styles.item}>
        <History className={iconStyle} />
        Version
        <ChevronRight className={cx(iconStyle, styles.submenuArrow)} />
      </Menu.SubmenuTrigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={4}>
          <Menu.Popup className={cx(styles.popup, styles.versions)}>
            <Menu.RadioGroup
              value={shownId}
              onValueChange={(id) => {
                const picked = versions.find((version) => version.id === id);
                if (picked && picked.id !== shownId) onPick(picked);
              }}
            >
              {versions.map((version, index) => (
                <Menu.RadioItem
                  key={version.id}
                  value={version.id}
                  closeOnClick
                  className={styles.radioItem}
                >
                  <Menu.RadioItemIndicator keepMounted className={styles.check}>
                    <Check className={iconStyle} />
                  </Menu.RadioItemIndicator>
                  {`Version ${version.number}${index === 0 ? " · latest" : ""}`}
                  <time className={styles.detail} dateTime={version.created_at}>
                    {timeAgo(version.created_at, now)}
                  </time>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  );
};

type DetailsAction = {
  heading: string;
  note: string;
  submit: string;
  pending: string;
  failure: string;
  needsChange: boolean;
};

const detailsActions = {
  edit: {
    heading: "Edit details",
    note: "Saving publishes a new version with these details in its page.",
    submit: "Save",
    pending: "Saving…",
    failure: "The details couldn’t be saved.",
    needsChange: true,
  },
  duplicate: {
    heading: "Duplicate",
    note: "The copy is yours, with this version’s files. Page data and comments stay behind.",
    submit: "Duplicate",
    pending: "Duplicating…",
    failure: "The copy couldn’t be made.",
    needsChange: false,
  },
} satisfies Record<string, DetailsAction>;

const failureMessage = (error: Error, { failure }: DetailsAction) =>
  error instanceof ORPCError && error.defined && error.code === "BAD_REQUEST"
    ? `${failure} ${error.message}`
    : (refusalReason(error) ?? failure);

/** Mounted while open, so it starts from the diorama's current details each time. */
const DetailsDialog = ({
  action,
  onOpenChange,
  initial,
  mutation,
  thumbnail,
}: {
  action: DetailsAction;
  onOpenChange: (open: boolean) => void;
  initial: DioramaDetails;
  mutation: UseMutationResult<unknown, Error, EditedDetails>;
  thumbnail?: EditableThumbnail | undefined;
}) => {
  const [details, setDetails] = useState(initial);
  const [thumbnailChange, setThumbnailChange] = useState<EditedDetails["thumbnail"]>();
  const reading = useMutation({
    mutationFn: thumbnailFromFile,
    onSuccess: (jpeg) => {
      setThumbnailChange({ type: "replace", jpeg });
    },
  });
  const edited = { title: details.title.trim(), description: details.description.trim() };
  const savable =
    !mutation.isPending &&
    !reading.isPending &&
    edited.title !== "" &&
    (!action.needsChange ||
      edited.title !== initial.title ||
      edited.description !== initial.description ||
      thumbnailChange !== undefined);
  const save = () => {
    if (!savable) return;
    mutation.mutate(
      { ...edited, thumbnail: thumbnailChange },
      {
        onSuccess: () => {
          onOpenChange(false);
        },
      },
    );
  };
  const saveOnEnter = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      save();
    }
  };

  return (
    <Dialog.Root
      open
      onOpenChange={(next) => {
        if (!mutation.isPending) onOpenChange(next);
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.dialog}>
          <Dialog.Title className={styles.title}>{action.heading}</Dialog.Title>
          <div className={styles.fields}>
            <TextField
              label="Title"
              value={details.title}
              maxLength={pageDetailCharacterLimits.titleLength}
              required
              onValueChange={(title) => {
                setDetails({ ...details, title });
              }}
              onKeyDown={saveOnEnter}
            />
            <TextField
              label="Description"
              value={details.description}
              maxLength={pageDetailCharacterLimits.descriptionLength}
              textareaRows={3}
              onValueChange={(description) => {
                setDetails({ ...details, description });
              }}
              onKeyDown={saveOnEnter}
            />
            {thumbnail && (
              <ThumbnailField
                current={thumbnail.current}
                change={thumbnailChange}
                onChange={setThumbnailChange}
                reading={reading}
                disabled={mutation.isPending}
              />
            )}
            <Dialog.Description className={styles.description}>{action.note}</Dialog.Description>
          </div>
          <ErrorMessage
            message={mutation.isError ? failureMessage(mutation.error, action) : undefined}
          />
          <div className={styles.actions}>
            <Dialog.Close className={button()} disabled={mutation.isPending}>
              Cancel
            </Dialog.Close>
            <button
              type="button"
              className={button({ variant: "primary" })}
              disabled={!savable}
              onClick={save}
            >
              {mutation.isPending ? action.pending : action.submit}
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

const ToggleItem = ({
  mutation,
  on,
  icons: [OffIcon, OnIcon],
  verbs: [offVerb, onVerb],
  close,
}: {
  mutation: UseMutationResult<unknown, Error, boolean>;
  on: boolean;
  icons: [LucideIcon, LucideIcon];
  verbs: [string, string];
  close: () => void;
}) => {
  const shownOn = mutation.isPending ? mutation.variables : on;
  const Icon = shownOn ? OffIcon : OnIcon;
  const verb = shownOn ? offVerb : onVerb;
  return (
    <Menu.Item
      className={styles.item}
      closeOnClick={false}
      disabled={mutation.isPending}
      onClick={() => {
        mutation.mutate(!on, { onSuccess: close });
      }}
    >
      <Icon className={iconStyle} />
      {mutation.isError
        ? (refusalReason(mutation.error) ?? `Couldn’t ${verb}. Try again`)
        : `${verb.charAt(0).toUpperCase()}${verb.slice(1)}`}
    </Menu.Item>
  );
};

const abilities: Record<Exclude<Role, "owner">, string> = {
  viewer: "You can view.",
  commenter: "You can view and comment.",
  editor: "You can edit.",
  manager: "You can edit, move and delete.",
};

/**
 * Views may be framed without `allow-forms` or `allow-modals`: buttons act directly, and the
 * confirmation is the page's own.
 */
export const DioramaMenu = ({
  role,
  owner,
  inSpace,
  share,
  move,
  showUserData,
  leave,
  title,
  description,
  thumbnail,
  pinned,
  archived,
  deletion,
  undoable = false,
  update,
  duplication,
  pinning,
  archiving,
  download,
  copyLink,
  openCurrentVersion,
  installation,
  versionChoice,
  isCallerDialogOpen = false,
  onMenuOrDialogOpenChange,
}: {
  role: Role;
  owner: string;
  inSpace: boolean;
  share: { label: string; onClick: () => void } | undefined;
  move: { label: string; onClick: () => void } | undefined;
  showUserData?: (() => void) | undefined;
  leave?: { mutation: UseMutationResult<unknown, Error, void>; note: string } | undefined;
  title: string;
  description: string | undefined;
  thumbnail?: EditableThumbnail | undefined;
  pinned: boolean;
  pinning: UseMutationResult<unknown, Error, boolean>;
  archived: boolean;
  archiving: UseMutationResult<unknown, Error, boolean>;
  deletion: UseMutationResult<unknown, Error, void>;
  undoable?: boolean;
  update: UseMutationResult<unknown, Error, EditedDetails>;
  duplication: UseMutationResult<unknown, Error, DioramaDetails>;
  download: { href: string } | { open: () => void } | undefined;
  copyLink?: (() => void) | undefined;
  openCurrentVersion: { href: string } | { open: () => void } | undefined;
  installation?: { onClick: () => void; isPending: boolean } | undefined;
  versionChoice?: VersionChoice | undefined;
  isCallerDialogOpen?: boolean;
  onMenuOrDialogOpenChange?: ((isOpen: boolean) => void) | undefined;
}) => {
  const isHydrated = useIsHydrated();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirming, setConfirming] = useState<"delete" | "leave">();
  const [detailing, setDetailing] = useState<keyof typeof detailsActions>();
  const isOpen =
    menuOpen || confirming !== undefined || detailing !== undefined || isCallerDialogOpen;
  const reportOpen = useEffectEvent((nowOpen: boolean) => {
    onMenuOrDialogOpenChange?.(nowOpen);
  });
  useEffect(() => {
    if (!isOpen) return undefined;
    reportOpen(true);
    return () => {
      reportOpen(false);
    };
  }, [isOpen]);
  const behindLatest = versionChoice !== undefined && isBehindLatest(versionChoice);
  const mayEdit = roleAllows(role, "publish");
  const mayArchive = roleAllows(role, "archive");
  const mayDelete = roleAllows(role, "delete");
  const shared = roleAllows(role, "share") ? share : undefined;
  const mayMove = roleAllows(role, "move");
  const needsOwnUserDataDialog = roleAllows(role, "manage_page_data") && !roleAllows(role, "share");
  const editHintId = useId();
  const details = { title, description: description ?? "" };
  const detailed =
    detailing === "edit"
      ? { action: detailsActions.edit, mutation: update, initial: details, thumbnail }
      : detailing === "duplicate"
        ? {
            action: detailsActions.duplicate,
            mutation: duplication,
            initial: { ...details, title: `${title} (copy)` },
          }
        : undefined;

  return (
    <>
      <Menu.Root
        open={menuOpen}
        onOpenChange={(open) => {
          if (open) {
            pinning.reset();
            archiving.reset();
          }
          setMenuOpen(open);
        }}
      >
        <Menu.Trigger
          className={cx(button({ size: "icon", variant: "ghost" }), styles.trigger)}
          aria-label={`Actions for ${title}`}
          title="More actions"
          disabled={!isHydrated}
        >
          <Ellipsis className={iconStyle} />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner
            align="end"
            sideOffset={4}
            collisionAvoidance={use(MenuCollisionContext)}
          >
            <Menu.Popup className={styles.popup}>
              {role !== "owner" && (
                <>
                  <Menu.Group>
                    <Menu.GroupLabel className={styles.access}>
                      {inSpace ? "Space" : "Owner"}: {owner}. {abilities[role]}
                    </Menu.GroupLabel>
                  </Menu.Group>
                  <Menu.Separator className={styles.separator} />
                </>
              )}
              {shared && (
                <Menu.Item className={styles.item} onClick={shared.onClick}>
                  <UserPlus className={iconStyle} />
                  {shared.label}
                </Menu.Item>
              )}
              {move && mayMove && (
                <Menu.Item className={styles.item} onClick={move.onClick}>
                  <FolderInput className={iconStyle} />
                  {move.label}
                </Menu.Item>
              )}
              {showUserData && needsOwnUserDataDialog && (
                <Menu.Item className={styles.item} onClick={showUserData}>
                  <Database className={iconStyle} />
                  User data…
                </Menu.Item>
              )}
              {versionChoice && versionChoice.versions.length > 1 && (
                <>
                  {"showHistory" in versionChoice ? (
                    <Menu.Item className={styles.item} onClick={versionChoice.showHistory}>
                      <History className={iconStyle} />
                      Version history…
                    </Menu.Item>
                  ) : (
                    <VersionSubmenu {...versionChoice} />
                  )}
                  <Menu.Separator className={styles.separator} />
                </>
              )}
              <ToggleItem
                mutation={pinning}
                on={pinned}
                icons={[PinOff, Pin]}
                verbs={["unpin", "pin"]}
                close={() => {
                  setMenuOpen(false);
                }}
              />
              {/* Saving publishes onto the latest version, so it starts from the latest's details. */}
              {mayEdit && (
                <Menu.Item
                  className={styles.item}
                  disabled={behindLatest}
                  aria-describedby={behindLatest ? editHintId : undefined}
                  onClick={() => {
                    update.reset();
                    setDetailing("edit");
                  }}
                >
                  <Pencil className={iconStyle} />
                  <span className={styles.label}>
                    Edit details…
                    {behindLatest && (
                      <span id={editHintId} className={styles.hint} aria-hidden="true">
                        Only on the latest version
                      </span>
                    )}
                  </span>
                </Menu.Item>
              )}
              <Menu.Item
                className={styles.item}
                onClick={() => {
                  duplication.reset();
                  setDetailing("duplicate");
                }}
              >
                <Copy className={iconStyle} />
                Duplicate…
              </Menu.Item>
              {copyLink && (
                <Menu.Item className={styles.item} onClick={copyLink}>
                  <Link2 className={iconStyle} />
                  Copy link
                </Menu.Item>
              )}
              {openCurrentVersion &&
                !behindLatest &&
                ("href" in openCurrentVersion ? (
                  <Menu.LinkItem
                    className={cx(styles.item, styles.linkItem)}
                    href={openCurrentVersion.href}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <ExternalLink className={iconStyle} />
                    Open on its own
                  </Menu.LinkItem>
                ) : (
                  <Menu.Item className={styles.item} onClick={openCurrentVersion.open}>
                    <ExternalLink className={iconStyle} />
                    Open on its own
                  </Menu.Item>
                ))}
              {installation && !behindLatest && (
                <Menu.Item
                  className={styles.item}
                  disabled={installation.isPending}
                  onClick={installation.onClick}
                >
                  <MonitorDown className={iconStyle} />
                  Install as app…
                </Menu.Item>
              )}
              {download && (
                <>
                  <Menu.Separator className={styles.separator} />
                  {"href" in download ? (
                    // The response is an attachment, so the page stays.
                    <Menu.LinkItem
                      className={cx(styles.item, styles.linkItem)}
                      href={download.href}
                    >
                      <Download className={iconStyle} />
                      Download
                    </Menu.LinkItem>
                  ) : (
                    <Menu.Item className={styles.item} onClick={download.open}>
                      <Download className={iconStyle} />
                      Download
                    </Menu.Item>
                  )}
                </>
              )}
              {(mayArchive || mayDelete || leave) && (
                <Menu.Separator className={styles.separator} />
              )}
              {mayArchive && (
                <ToggleItem
                  mutation={archiving}
                  on={archived}
                  icons={[ArchiveRestore, Archive]}
                  verbs={["unarchive", "archive"]}
                  close={() => {
                    setMenuOpen(false);
                  }}
                />
              )}
              {mayDelete && (
                <Menu.Item
                  className={cx(styles.item, styles.danger)}
                  disabled={deletion.isPending}
                  onClick={() => {
                    if (undoable) {
                      deletion.mutate();
                      return;
                    }
                    deletion.reset();
                    setConfirming("delete");
                  }}
                >
                  <Trash2 className={iconStyle} />
                  {undoable ? "Delete" : "Delete…"}
                </Menu.Item>
              )}
              {leave && (
                <Menu.Item
                  className={cx(styles.item, styles.danger)}
                  onClick={() => {
                    leave.mutation.reset();
                    setConfirming("leave");
                  }}
                >
                  <LogOut className={iconStyle} />
                  Leave…
                </Menu.Item>
              )}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      {detailed && (
        <DetailsDialog
          onOpenChange={(open) => {
            if (!open) setDetailing(undefined);
          }}
          {...detailed}
        />
      )}
      <ConfirmDialog
        open={confirming === "delete"}
        title={`Delete “${title}”?`}
        error={
          deletion.isError
            ? (refusalReason(deletion.error) ?? `“${title}” couldn’t be deleted.`)
            : undefined
        }
        isPending={deletion.isPending}
        confirmLabel="Delete"
        pendingLabel="Deleting…"
        onConfirm={() => {
          deletion.mutate(undefined, {
            onSuccess: () => {
              setConfirming(undefined);
            },
          });
        }}
        onClose={() => {
          setConfirming(undefined);
        }}
      >
        It stops opening for everyone, its links included. You can restore it from Deleted in the
        app.
      </ConfirmDialog>
      {leave && (
        <ConfirmDialog
          open={confirming === "leave"}
          title={`Leave “${title}”?`}
          error={leave.mutation.isError ? `You couldn’t leave “${title}”. Try again.` : undefined}
          isPending={leave.mutation.isPending}
          confirmLabel="Leave"
          pendingLabel="Leaving…"
          onConfirm={() => {
            leave.mutation.mutate(undefined, {
              onSuccess: () => {
                setConfirming(undefined);
              },
            });
          }}
          onClose={() => {
            setConfirming(undefined);
          }}
        >
          {leave.note}
        </ConfirmDialog>
      )}
    </>
  );
};
