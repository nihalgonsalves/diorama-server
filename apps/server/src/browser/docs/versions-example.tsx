"use client";

import { VersionItem, VersionList } from "../shell/version-list.tsx";

const now = Temporal.Instant.from("2027-01-08T12:00:00Z");

const versions = [
  { number: 3, publisher: "you", created_at: "2027-01-08T10:00:00Z" },
  { number: 2, publisher: "you", created_at: "2027-01-07T12:00:00Z" },
  { number: 1, publisher: "you", created_at: "2027-01-05T12:00:00Z" },
];

const ignoreOpen = () => undefined;

export const VersionsExample = () => (
  <VersionList>
    {versions.map((version) => (
      <VersionItem
        key={version.number}
        version={version}
        isLatest={version.number === 3}
        isShown={version.number === 2}
        now={now}
        onOpen={ignoreOpen}
      />
    ))}
  </VersionList>
);
