import { Dialog } from "@base-ui/react/dialog";
import { useMutation } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import { useId, useState } from "react";

import { css, cx } from "#styled-system/css";
import { flex, hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { dialogStyles } from "../../shared/dialog.ts";
import { ErrorMessage } from "../../shared/error-message.tsx";
import { iconStyle } from "../../shared/icon.ts";
import { inputStyle } from "../../shared/input.ts";
import { countOf } from "../../shared/locale.ts";
import {
  maxSpaceNameLength,
  spaceNameSchema,
  type Space,
  type SpaceAudience,
  type SpaceList,
} from "../../shared/spaces.ts";
import { orpc } from "../api-client.ts";
import { hintStyle } from "../sharing/dialog-styles.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { audienceOf, diorama, isSameAudience, person } from "./audience.ts";
import type { ShownOrg } from "./spaces.tsx";

const styles = {
  ...dialogStyles,
  title: css({
    margin: "0",
    fontSize: "heading-sm",
    lineHeight: "heading-sm",
    fontWeight: "semibold",
  }),
  form: flex({ direction: "column", gap: "4" }),
  field: flex({ direction: "column", gap: "1" }),
  label: css({ fontWeight: "medium" }),
  choices: flex({ direction: "column", gap: "2", margin: "0", padding: "0", borderStyle: "none" }),
  legend: css({ padding: "0", marginBottom: "1", fontWeight: "medium" }),
  choice: hstack({ gap: "2" }),
  radio: css({ accentColor: "background-brand", flexShrink: "0", margin: "0" }),
  choiceLabel: css({ minWidth: "0", overflowWrap: "anywhere" }),
  group: flex({ direction: "column", gap: "1", paddingInlineStart: "6" }),
  box: css({
    padding: "3",
    borderRadius: "md",
    background: "background-secondary",
    overflowWrap: "anywhere",
  }),
  consequences: css({ marginTop: "1", marginBottom: "0", paddingInlineStart: "4" }),
  warning: hstack({
    gap: "2",
    alignItems: "flex-start",
    padding: "3",
    borderRadius: "md",
    background: "background-warning",
  }),
  warningIcon: cx(iconStyle, css({ flexShrink: "0", marginTop: "0.5", color: "text-warning" })),
  warningText: css({ minWidth: "0", margin: "0", overflowWrap: "anywhere" }),
  actions: hstack({ gap: "2", justify: "flex-end" }),
};

const dioramasOf = ({ dioramas: count }: Space) =>
  count === 0 ? "its dioramas" : `${count === 1 ? "" : "all "}${countOf(count, diorama)}`;

const Consequences = ({
  space,
  to,
  list,
  orgName,
}: {
  space: Space;
  to: SpaceAudience;
  list: SpaceList;
  orgName: string;
}) => {
  const before = audienceOf(space.audience, list, orgName);
  const after = audienceOf(to, list, orgName);
  const who = `${countOf(after.people, person)} can open and edit`;
  return (
    <>
      <div className={styles.box}>
        <div className={styles.label}>When you save</div>
        <ul className={styles.consequences}>
          <li>
            {to.type === "everyone" ? (
              "Nobody loses access."
            ) : (
              <>
                Only people in <bdi>{after.name}</bdi> keep access through this space.
              </>
            )}
          </li>
          <li>
            {who} {dioramasOf(space)}.
          </li>
        </ul>
      </div>
      {after.includesYou && !before.includesYou && (
        <div className={styles.warning}>
          <ShieldAlert className={styles.warningIcon} aria-hidden="true" />
          <p className={styles.warningText}>
            <strong>This gives you access.</strong> You aren’t in <bdi>{before.name}</bdi>, but{" "}
            {to.type === "everyone" ? (
              `${after.name} can use the space`
            ) : (
              <>
                you are in <bdi>{after.name}</bdi>
              </>
            )}
            . The activity log will show that.
          </p>
        </div>
      )}
    </>
  );
};

type Settings = { name: string; audience: SpaceAudience };

const SpaceForm = ({
  org,
  list,
  space,
  isSaving,
  hasFailed,
  onSave,
}: {
  org: ShownOrg;
  list: SpaceList;
  space: Space | undefined;
  isSaving: boolean;
  hasFailed: boolean;
  onSave: (settings: Settings) => void;
}) => {
  const ids = { name: useId(), group: useId(), everyone: useId() };
  const [name, setName] = useState(space?.name ?? "");
  const [type, setType] = useState<SpaceAudience["type"]>(space?.audience.type ?? "everyone");
  const currentGroupId = space?.audience.type === "group" ? space.audience.group_id : undefined;
  const [groupId, setGroupId] = useState(currentGroupId);
  const groups = list.groups.filter(({ id, people }) => people > 0 || id === currentGroupId);
  const group = groups.find(({ id }) => id === groupId);
  const audience: SpaceAudience | undefined =
    type === "everyone" ? { type } : group && { type, group_id: group.id };
  const isComplete = spaceNameSchema.safeParse(name).success && audience !== undefined;

  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        if (isComplete && !isSaving) onSave({ name: name.trim(), audience });
      }}
    >
      <label className={styles.field} htmlFor={ids.name}>
        <span className={styles.label}>Name</span>
        <input
          id={ids.name}
          className={inputStyle}
          value={name}
          maxLength={maxSpaceNameLength}
          placeholder="Design handbook"
          autoComplete="off"
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </label>
      <fieldset className={styles.choices}>
        <legend className={styles.legend}>Who can use it</legend>
        <label className={styles.choice} htmlFor={ids.everyone}>
          <input
            id={ids.everyone}
            type="radio"
            name="audience"
            className={styles.radio}
            checked={type === "everyone"}
            onChange={() => {
              setType("everyone");
            }}
          />
          <span className={styles.choiceLabel}>Everyone in {org.name}</span>
        </label>
        <label className={styles.choice} htmlFor={ids.group}>
          <input
            id={ids.group}
            type="radio"
            name="audience"
            className={styles.radio}
            checked={type === "group"}
            onChange={() => {
              setType("group");
            }}
          />
          One group
        </label>
        {type === "group" && (
          <div className={styles.group}>
            <select
              aria-label="Group"
              className={inputStyle}
              value={groupId ?? ""}
              onChange={(event) => {
                setGroupId(groups.find(({ id }) => id === event.target.value)?.id);
              }}
            >
              <option value="">Choose a group</option>
              {groups.map(({ id, name: groupName, people }) => (
                <option key={id} value={id}>
                  {withVisibleCharacters(groupName)} · {countOf(people, person)}
                </option>
              ))}
            </select>
            <span className={hintStyle}>
              A group appears here once someone in it has signed in.
            </span>
          </div>
        )}
      </fieldset>
      {space && audience && !isSameAudience(space.audience, audience) && (
        <Consequences space={space} to={audience} list={list} orgName={org.name} />
      )}
      <ErrorMessage
        message={
          hasFailed
            ? "The space couldn’t be saved. Check your connection and try again."
            : undefined
        }
      />
      <div className={styles.actions}>
        <Dialog.Close className={button()} disabled={isSaving}>
          Cancel
        </Dialog.Close>
        <button
          type="submit"
          className={button({ variant: "primary" })}
          disabled={!isComplete || isSaving}
        >
          {space ? "Save" : "Create space"}
        </button>
      </div>
    </form>
  );
};

export const SpaceDialog = ({
  org,
  list,
  space,
  onSaved,
  onFailed,
  onClose,
}: {
  org: ShownOrg;
  list: SpaceList;
  space: Space | undefined;
  onSaved: (saved: SpaceList, message: string) => void;
  onFailed: () => Promise<void>;
  onClose: () => void;
}) => {
  const save = useMutation({
    networkMode: "always",
    mutationFn: async ({ to, isRetry }: { to: Settings; isRetry: boolean }) => {
      if (!space) return orpc.spaces.create.call({ org_id: org.id, ...to });
      // A save that seemed to fail may still apply, so a retry sends everything.
      const change = {
        ...((isRetry || to.name !== space.name) && { name: to.name }),
        ...((isRetry || !isSameAudience(space.audience, to.audience)) && { audience: to.audience }),
      };
      return Object.keys(change).length === 0
        ? list
        : orpc.spaces.change.call({ org_id: org.id, space_id: space.id, ...change });
    },
    onSuccess: (saved, { to }) => {
      onSaved(saved, `${space ? "Saved" : "Created"} ${withVisibleCharacters(to.name)}.`);
    },
    onError: onFailed,
  });

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop forceRender className={styles.backdrop} />
        <Dialog.Popup className={styles.wideDialog}>
          <Dialog.Title className={styles.title}>{space ? "Edit space" : "New space"}</Dialog.Title>
          <SpaceForm
            org={org}
            list={list}
            space={space}
            isSaving={save.isPending}
            hasFailed={save.isError}
            onSave={(to) => {
              save.mutate({ to, isRetry: save.isError });
            }}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
