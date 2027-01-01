"use client";

import { useRef } from "react";

import type { DioramaSharing, Person } from "../../shared/sharing.ts";
import { GeneralAccess, PeopleList } from "../sharing/access-lists.tsx";
import { withVisibleCharacters } from "../visible-characters.ts";

const sharedWith: Pick<DioramaSharing, "entries" | "guests" | "invitations"> = {
  entries: [
    {
      subject: { kind: "person", user_id: "usr_jo", name: "Jo", email: "jo@example.com" },
      role: "commenter",
    },
    { subject: { kind: "everyone" }, role: "viewer" },
  ],
  guests: [],
  invitations: [],
};

const ignoreChange = () => undefined;

export const AccessExample = ({
  owner,
  orgName,
}: {
  owner: Pick<Person, "name" | "email">;
  orgName: string;
}) => {
  const field = useRef<HTMLTextAreaElement>(null);
  const sharing: DioramaSharing = {
    version: 1,
    org_name: orgName,
    org_kind: "team",
    owner: { user_id: "usr_owner", ...owner },
    ...sharedWith,
  };
  return (
    <>
      <PeopleList
        sharing={sharing}
        addedIds={[]}
        disabled={false}
        fieldRef={field}
        onChangeRole={ignoreChange}
      />
      <GeneralAccess
        sharing={sharing}
        orgName={withVisibleCharacters(orgName)}
        disabled={false}
        onChange={ignoreChange}
      />
    </>
  );
};
