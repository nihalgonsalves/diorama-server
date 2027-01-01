import { displayName, inQuotes } from "@diorama-server/core/auth/display-names";
import { orgPath, spacePath } from "@diorama-server/core/orgs/org-paths";
import { Box, UserRound } from "lucide-react";

import { css } from "#styled-system/css";
import { flex } from "#styled-system/patterns";

import { countOf } from "../../shared/locale.ts";
import type { MoveDestinations, MoveInput } from "../../shared/moving.ts";
import { RadioList, type RadioOption } from "../../shared/radio-list.tsx";
import { withVisibleCharacters } from "../visible-characters.ts";

import { AudienceChip } from "./audience-chip.tsx";
import { audienceOf, person } from "./audience.ts";

const styles = {
  space: flex({ wrap: "wrap", align: "center", gap: "2" }),
  effects: css({
    margin: "0",
    // The docs load Tailwind's preflight, which removes list bullets.
    listStyleType: "disc",
    paddingBlock: "3",
    paddingInlineStart: "6",
    paddingInlineEnd: "3",
    borderRadius: "md",
    background: "background-secondary",
    overflowWrap: "anywhere",
  }),
};

export type MovedTo = { owner: string; inSpace: boolean };

export type Destination = RadioOption<string> & {
  to: MoveInput["to"];
  name: string;
  movedTo: MovedTo;
  path: string;
  effects: string[];
};

export const destinationsIn = (list: MoveDestinations, orgSlug: string): Destination[] => {
  const orgName = withVisibleCharacters(list.org_name);
  const current = list.spaces.find(({ id }) => id === list.current_space_id);
  const currentName = current && withVisibleCharacters(current.name);
  const spaces = list.spaces
    .filter((space) => space !== current)
    .map((space): Destination => {
      const name = withVisibleCharacters(space.name);
      const audience = audienceOf(space.audience, list, orgName);
      return {
        value: space.id,
        label: (
          <span className={styles.space}>
            <bdi>{name}</bdi>
            <AudienceChip audience={audience} orgName={orgName} />
          </span>
        ),
        Icon: Box,
        to: { type: "space", space_id: space.id },
        name,
        movedTo: { owner: inQuotes(displayName(space.name) ?? name), inSpace: true },
        path: spacePath(orgSlug, space.id),
        effects: [
          `${countOf(audience.people, person)} can open, edit, move and delete it.`,
          ...(currentName === undefined
            ? [
                "They can read page data that only you can see now, such as survey answers.",
                "Its sharing ends. People you shared it with lose access, unless they can use this space.",
              ]
            : [
                `They can read page data that only people in ${currentName} can see now, such as survey answers.`,
                `People in ${currentName} lose access, unless they can use this space.`,
              ]),
        ],
      };
    });
  if (currentName === undefined) return spaces;
  return [
    ...spaces,
    {
      value: "own-library",
      label: "Your library",
      Icon: UserRound,
      to: { type: "own-library" },
      name: "your library",
      movedTo: { owner: "you", inSpace: false },
      path: orgPath(orgSlug),
      effects: ["Only you can open it.", `Everyone else in ${currentName} loses access.`],
    },
  ];
};

export const MoveDestinationPicker = ({
  destinations,
  destination,
  onChoose,
}: {
  destinations: Destination[];
  destination: Destination | undefined;
  onChoose: (value: string) => void;
}) => (
  <>
    <RadioList
      legend="Where to"
      options={destinations}
      value={destination?.value}
      onChange={onChoose}
    />
    {destination && (
      <ul className={styles.effects} aria-label="What changes">
        {destination.effects.map((effect) => (
          <li key={effect}>{effect}</li>
        ))}
      </ul>
    )}
  </>
);
