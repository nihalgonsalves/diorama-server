import { Dialog } from "@base-ui/react/dialog";
import { type TypeId, typeId } from "@diorama-server/core/type-ids";
import { useMutation } from "@tanstack/react-query";
import { Building2, ShieldAlert, Users } from "lucide-react";
import { useState } from "react";

import { css, cx } from "#styled-system/css";
import { flex, hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { dialogStyles } from "../../shared/dialog.ts";
import { ErrorMessage } from "../../shared/error-message.tsx";
import { iconStyle } from "../../shared/icon.ts";
import { countOf } from "../../shared/locale.ts";
import { RadioList, type RadioOption } from "../../shared/radio-list.tsx";
import {
  maxSpaceNameLength,
  spaceNameSchema,
  type Space,
  type SpaceAudience,
  type SpaceList,
} from "../../shared/spaces.ts";
import { TextField } from "../../shared/text-field.tsx";
import { isNotFound, isRefusal, isTooManyRequests, orpc } from "../api-client.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { audienceOf, diorama, isSameAudience, person } from "./audience.ts";

export type ShownOrg = { id: TypeId<"org">; name: string };

const styles = {
  ...dialogStyles,
  title: css({
    margin: "0",
    fontSize: "heading-sm",
    lineHeight: "heading-sm",
    fontWeight: "semibold",
  }),
  form: flex({ direction: "column", gap: "4" }),
  fields: cx(
    flex({ direction: "column", gap: "4" }),
    css({ minWidth: "0", margin: "0", padding: "0", borderStyle: "none" }),
  ),
  label: css({ fontWeight: "medium" }),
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
  const who = `${countOf(after.people, person)} can open, edit, move and delete`;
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

const everyone = "everyone";

const audienceOptions = (
  { people, groups }: SpaceList,
  orgName: string,
  current: SpaceAudience | undefined,
): (RadioOption<string> & { audience: SpaceAudience })[] => {
  const isCurrent = ({ id }: { id: string }) =>
    current?.type === "group" && current.group_id === id;
  // The current group comes first, because it could otherwise be scrolled out of view.
  const offered = [
    ...groups.filter(isCurrent),
    ...groups.filter((group) => group.people > 0 && !isCurrent(group)),
  ];
  return [
    {
      value: everyone,
      audience: { type: "everyone" },
      label: `Everyone in ${orgName}`,
      detail: countOf(people, person),
      Icon: Building2,
    },
    ...offered.map((group) => ({
      value: group.id,
      audience: { type: "group" as const, group_id: group.id },
      label: <bdi>{withVisibleCharacters(group.name)}</bdi>,
      detail: countOf(group.people, person),
      Icon: Users,
    })),
  ];
};

type Settings = { name: string; audience: SpaceAudience };

const failureMessage = (failure: Error, space: Space | undefined) => {
  if (isTooManyRequests(failure)) {
    return "You created too many spaces in the last hour. Try again later.";
  }
  if (!isNotFound(failure)) {
    return `The space couldn’t be ${space ? "saved" : "created"}. Check your connection and try again.`;
  }
  return space
    ? "You can’t save this space any more. Reload the page to see what changed."
    : "You can’t create this space. Reload the page and try again.";
};

const SpaceForm = ({
  org,
  list,
  space,
  isSaving,
  failure,
  onSave,
}: {
  org: ShownOrg;
  list: SpaceList;
  space: Space | undefined;
  isSaving: boolean;
  failure: Error | null;
  onSave: (settings: Settings) => void;
}) => {
  const [name, setName] = useState(space?.name ?? "");
  const [chosen, setChosen] = useState<string>(
    space?.audience.type === "group" ? space.audience.group_id : everyone,
  );
  const options = audienceOptions(list, org.name, space?.audience);
  const audience = options.find(({ value }) => value === chosen)?.audience;
  // The space may exist although creating it seemed to fail, and only a retry with the same settings
  // then succeeds.
  const isLocked = !space && (isSaving || (failure !== null && !isRefusal(failure)));
  const parsedName = spaceNameSchema.safeParse(name);

  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        if (parsedName.success && audience && !isSaving)
          onSave({ name: parsedName.data, audience });
      }}
    >
      <fieldset className={styles.fields} disabled={isLocked}>
        <TextField
          label="Name"
          value={name}
          error={
            name.trim() === "" || parsedName.success
              ? undefined
              : parsedName.error.issues[0]?.message
          }
          maxLength={maxSpaceNameLength}
          placeholder="Design handbook"
          autoComplete="off"
          onValueChange={setName}
        />
        <RadioList legend="Who can use it" options={options} value={chosen} onChange={setChosen} />
      </fieldset>
      {space && audience && !isSameAudience(space.audience, audience) && (
        <Consequences space={space} to={audience} list={list} orgName={org.name} />
      )}
      <ErrorMessage message={failure === null ? undefined : failureMessage(failure, space)} />
      <div className={styles.actions}>
        <Dialog.Close className={button()} disabled={isSaving}>
          Cancel
        </Dialog.Close>
        <button
          type="submit"
          className={button({ variant: "primary" })}
          disabled={!parsedName.success || !audience || isSaving}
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
  onSaved: (spaceId: Space["id"], message: string) => void;
  onFailed?: () => Promise<void>;
  onClose: () => void;
}) => {
  const [newSpaceId] = useState(() => typeId("spc", crypto.randomUUID()));
  const save = useMutation({
    networkMode: "always",
    mutationFn: async ({ to, isRetry }: { to: Settings; isRetry: boolean }) => {
      if (!space) {
        await orpc.spaces.create.call({ org_id: org.id, space_id: newSpaceId, ...to });
        return;
      }
      // A save that seemed to fail may still apply, so a retry sends everything.
      const change = {
        ...((isRetry || to.name !== space.name) && { name: to.name }),
        ...((isRetry || !isSameAudience(space.audience, to.audience)) && { audience: to.audience }),
      };
      if (Object.keys(change).length > 0) {
        await orpc.spaces.change.call({ org_id: org.id, space_id: space.id, ...change });
      }
    },
    onSuccess: (_, { to }) => {
      onSaved(
        space?.id ?? newSpaceId,
        `${space ? "Saved" : "Created"} ${withVisibleCharacters(to.name)}.`,
      );
    },
    onError: async () => onFailed?.(),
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
            failure={save.error}
            onSave={(to) => {
              save.mutate({ to, isRetry: save.isError });
            }}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
