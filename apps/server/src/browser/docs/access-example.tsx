"use client";

import { useRef } from "react";

import type { DioramaSharing } from "../../shared/sharing.ts";
import { GeneralAccess, PeopleList } from "../sharing/access-lists.tsx";

const sharing: DioramaSharing = {
  version: 1,
  org_name: "Acme",
  org_kind: "team",
  owner: { user_id: "usr_maya", name: "Maya", email: "maya@example.com" },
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

export const AccessExample = () => {
  const field = useRef<HTMLTextAreaElement>(null);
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
        orgName={sharing.org_name}
        disabled={false}
        onChange={ignoreChange}
      />
    </>
  );
};
