"use client";

import type { MoveDestinations } from "../../shared/moving.ts";
import { destinationsIn, MoveDestinationPicker } from "../spaces/move-destinations.tsx";

const spacesToMoveTo: Omit<MoveDestinations, "org_name"> = {
  people: 24,
  groups: [{ id: "grp_design", name: "Design", people: 6, includes_you: true }],
  spaces: [
    {
      id: "spc_campaigns",
      name: "Campaigns",
      audience: { type: "group", group_id: "grp_design" },
      dioramas: 4,
    },
    { id: "spc_events", name: "Events", audience: { type: "everyone" }, dioramas: 9 },
  ],
};

const ignoreChoice = () => undefined;

export const MoveExample = ({ orgName }: { orgName: string }) => {
  const destinations = destinationsIn({ org_name: orgName, ...spacesToMoveTo }, "example");
  return (
    <MoveDestinationPicker
      destinations={destinations}
      destination={destinations.at(0)}
      onChoose={ignoreChoice}
    />
  );
};
