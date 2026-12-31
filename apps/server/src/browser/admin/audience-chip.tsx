import type { AudienceAtTheTime } from "@diorama-server/core/orgs/org-events";
import { Building2, Users } from "lucide-react";

import { css, cx } from "#styled-system/css";

import { pillStyle } from "../../shared/pill.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

const styles = {
  chip: cx(pillStyle, css({ maxWidth: "full", overflowWrap: "anywhere" })),
  icon: css({
    display: "inline-block",
    width: "3",
    height: "3",
    marginInlineEnd: "1",
    verticalAlign: "middle",
  }),
  kind: css({ srOnly: true }),
};

export const AudienceChip = ({
  audience,
  orgName,
}: {
  audience: AudienceAtTheTime;
  orgName: string;
}) => {
  const Icon = audience.type === "group" ? Users : Building2;
  return (
    <span className={styles.chip}>
      <Icon className={styles.icon} aria-hidden="true" />
      {audience.type === "group" ? (
        <>
          <span className={styles.kind}>Group: </span>
          <bdi>{withVisibleCharacters(audience.name)}</bdi>
        </>
      ) : (
        <>Everyone in {orgName}</>
      )}
    </span>
  );
};
