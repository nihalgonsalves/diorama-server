import { Box } from "lucide-react";
import type { ComponentProps } from "react";

import { css } from "#styled-system/css";

import { emptyListStyle } from "../../shared/empty-list.tsx";
import { ItemRow } from "../../shared/item-row.tsx";
import { countOf } from "../../shared/locale.ts";
import { CardRows } from "../../shared/section.tsx";
import type { Space, SpaceList } from "../../shared/spaces.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { AudienceChip } from "./audience-chip.tsx";
import { audienceOf, diorama, person } from "./audience.ts";

const styles = {
  emptyTitle: css({ margin: "0", fontWeight: "medium" }),
  emptyText: css({ marginTop: "1", marginBottom: "0", color: "text-secondary" }),
};

export const SpaceRows = ({
  list,
  orgName,
  controlsFor,
}: {
  list: SpaceList;
  orgName: string;
  controlsFor: (
    space: Pick<Space, "id" | "name">,
  ) => Pick<ComponentProps<typeof ItemRow>, "action" | "renderLink">;
}) =>
  list.spaces.length === 0 ? (
    <div className={emptyListStyle}>
      <p className={styles.emptyTitle}>No spaces yet</p>
      <p className={styles.emptyText}>
        Create one for a team or a project. Its dioramas belong to the space, and stay when someone
        leaves.
      </p>
    </div>
  ) : (
    <CardRows>
      {list.spaces.map((space) => {
        const audience = audienceOf(space.audience, list, orgName);
        const name = withVisibleCharacters(space.name);
        return (
          <ItemRow
            key={space.id}
            icon={Box}
            name={name}
            tags={
              <AudienceChip
                audience={{ type: space.audience.type, name: audience.name }}
                orgName={orgName}
              />
            }
            detail={`${countOf(audience.people, person)} · ${countOf(space.dioramas, diorama)}`}
            {...controlsFor({ id: space.id, name })}
          />
        );
      })}
    </CardRows>
  );
