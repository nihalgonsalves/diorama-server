"use client";

import type { OrgEventDetail } from "@diorama-server/core/orgs/org-events";
import { adminActivityPath } from "@diorama-server/core/orgs/org-paths";
import type { ReactNode } from "react";

import { css, cx } from "#styled-system/css";
import { flex } from "#styled-system/patterns";

import { emptyListStyle } from "../../shared/empty-list.tsx";
import { CardRow, CardRows } from "../../shared/section.tsx";
import type { OrgEventSummary } from "../../shared/spaces.ts";
import { dayAndTimeOf } from "../day.ts";
import { PageLinks } from "../page-links.tsx";
import { AudienceChip } from "../spaces/audience-chip.tsx";
import { useTimeZone } from "../use-time-zone.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

const small = { color: "text-secondary", fontSize: "text-xs", lineHeight: "text-xs" } as const;

const styles = {
  line: flex({ wrap: "wrap", justify: "space-between", columnGap: "3", rowGap: "0.5" }),
  what: css({ minWidth: "0", overflowWrap: "anywhere" }),
  actor: css({ fontWeight: "medium" }),
  email: css(small),
  deletedActor: css({ color: "text-secondary", fontStyle: "italic" }),
  time: css(small, { flexShrink: "0" }),
  detail: cx(
    flex({ wrap: "wrap", align: "center", gap: "1" }),
    css(small, { marginTop: "0.5", marginBottom: "0" }),
  ),
  gainedAccess: css({
    display: "inline-block",
    marginTop: "2",
    paddingInline: "2",
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-warning",
    borderRadius: "full",
    background: "background-warning",
    color: "text-primary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
  }),
};

const Name = ({ children }: { children: string }) => <bdi>{withVisibleCharacters(children)}</bdi>;

const Actor = ({ actor }: { actor: OrgEventSummary["actor"] }) => {
  if (actor.type === "deleted")
    return <span className={styles.deletedActor}>A deleted account</span>;
  const { user_id: userId, name, email } = actor;
  return (
    <>
      <span className={styles.actor}>
        <Name>{name ?? email ?? userId}</Name>
      </span>
      {name !== undefined && (
        <>
          {" "}
          <span className={styles.email}>
            {email === undefined ? "No email" : <Name>{email}</Name>}
          </span>
        </>
      )}
    </>
  );
};

const describe = (
  detail: OrgEventDetail,
  orgName: string,
): { what: ReactNode; detail: ReactNode } => {
  switch (detail.type) {
    case "space-created":
      return {
        what: (
          <>
            created the space <Name>{detail.name}</Name>
          </>
        ),
        detail: (
          <>
            For <AudienceChip audience={detail.audience} orgName={orgName} />
          </>
        ),
      };
    case "space-renamed":
      return {
        what: (
          <>
            renamed the space <Name>{detail.from}</Name> to <Name>{detail.to}</Name>
          </>
        ),
        detail: "No change to who can use it",
      };
    case "space-audience-changed":
      return {
        what: (
          <>
            changed who can use the space <Name>{detail.name}</Name>
          </>
        ),
        detail: (
          <>
            From <AudienceChip audience={detail.from} orgName={orgName} /> to{" "}
            <AudienceChip audience={detail.to} orgName={orgName} />
          </>
        ),
      };
    default:
      return detail satisfies never;
  }
};

export const Activity = ({
  orgSlug,
  orgName,
  page,
  events,
  hasNext,
  now,
}: {
  orgSlug: string;
  orgName: string;
  page: number;
  events: OrgEventSummary[];
  hasNext: boolean;
  now: string;
}) => {
  const timeZone = useTimeZone();
  return (
    <>
      {events.length === 0 ? (
        <p className={emptyListStyle}>{page === 1 ? "No changes yet." : "No more changes."}</p>
      ) : (
        <CardRows>
          {events.map(({ id, actor, created_at, detail }) => {
            const described = describe(detail, orgName);
            return (
              <CardRow key={id}>
                <div className={styles.line}>
                  <span className={styles.what}>
                    <Actor actor={actor} /> {described.what}
                  </span>
                  <time dateTime={created_at} className={styles.time}>
                    {dayAndTimeOf(
                      Temporal.Instant.from(created_at),
                      Temporal.Instant.from(now),
                      timeZone,
                    )}
                  </time>
                </div>
                <p className={styles.detail}>{described.detail}</p>
                {detail.type === "space-audience-changed" && detail.actorGainedAccess && (
                  <span className={styles.gainedAccess}>Gave themselves access</span>
                )}
              </CardRow>
            );
          })}
        </CardRows>
      )}
      <PageLinks
        page={page}
        hasNext={hasNext}
        pathOf={(other) =>
          other === 1
            ? adminActivityPath(orgSlug)
            : `${adminActivityPath(orgSlug)}?page=${String(other)}`
        }
      />
    </>
  );
};
