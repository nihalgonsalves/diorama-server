import { type ListScope, listScopes } from "@diorama-server/core/dioramas/diorama-store";
import { Fragment, type ReactNode } from "react";

import { css, cx } from "#styled-system/css";
import { flex } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import emptyStage from "../assets/empty-stage.svg?inline";
import searchedStage from "../assets/searched-stage.svg?inline";

import { everyoneAt, type ListSearch, scopeName } from "./list-search.ts";

export const emptyListStyle = css({
  paddingBlock: "8",
  paddingInline: "4",
  borderRadius: "lg",
  background: "background-secondary",
  textAlign: "center",
});

const styles = {
  illustration: css({ display: "block", marginInline: "auto", marginBottom: "4" }),
  message: css({ margin: "0", overflowWrap: "anywhere" }),
  actions: flex({ wrap: "wrap", justify: "center", gap: "2", marginTop: "4" }),
  action: css({ whiteSpace: "normal", overflowWrap: "anywhere" }),
};

type RenderSearch = (props: {
  search: ListSearch;
  className: string;
  children: ReactNode;
}) => ReactNode;

type Explanation = { message: string; waysOut: WayOut[] };
type WayOut = { label: string; change: Partial<ListSearch>; isPrimary?: boolean };

const explain = (
  { query, scope, archived }: ListSearch,
  orgName: string | undefined,
  spaceName: string | undefined,
): Explanation => {
  const name = spaceName ?? scopeName(scope, orgName);
  const showActive: WayOut = { label: "Show active ones", change: { archived: false } };
  if (query !== undefined) {
    const wider = scope === "direct" ? "everyone" : "direct";
    return {
      message: `No ${archived ? "archived " : ""}results for “${query}” in ${name}.`,
      waysOut: [
        archived
          ? showActive
          : {
              label: `Search ${scopeName(wider, orgName)}`,
              change: { scope: wider },
              isPrimary: true,
            },
        { label: "Clear search", change: { query: undefined } },
      ],
    };
  }
  if (archived) return { message: `Nothing archived in ${name}.`, waysOut: [showActive] };
  if (spaceName !== undefined) {
    return {
      message: "Nothing here yet. Choose “Move to…” in a diorama’s menu to move it here.",
      waysOut: [],
    };
  }
  const seeEveryones: WayOut = {
    label: `See what’s shared with ${everyoneAt(orgName)}`,
    change: { scope: "everyone" },
  };
  switch (scope) {
    case "direct":
      return {
        message: "Nothing here yet. Ask an agent to publish a diorama.",
        waysOut: [seeEveryones],
      };
    case "owned":
      return {
        message: "You haven’t published anything yet. Ask an agent to publish a diorama.",
        waysOut: [{ label: "See what’s shared with me", change: { scope: "shared" } }],
      };
    case "shared":
      return {
        message: "Nothing has been shared with you directly.",
        waysOut: [seeEveryones],
      };
    case "everyone":
    default:
      return {
        message: `Nothing else is shared with ${everyoneAt(orgName)}.`,
        waysOut: [{ label: "Go to Home", change: { scope: "direct" } }],
      };
  }
};

export const EmptyList = ({
  search,
  scopes = listScopes,
  orgName,
  spaceName,
  renderSearch,
}: {
  search: ListSearch;
  scopes?: readonly ListScope[] | undefined;
  orgName?: string | undefined;
  spaceName?: string | undefined;
  renderSearch: RenderSearch;
}) => {
  const { message, waysOut } = explain(search, orgName, spaceName);
  const waysOutHere = waysOut.filter(
    ({ change: { scope } }) => scope === undefined || scopes.includes(scope),
  );
  return (
    <div className={emptyListStyle}>
      <img
        src={search.query === undefined ? emptyStage : searchedStage}
        width="160"
        height="160"
        alt=""
        className={styles.illustration}
      />
      <p className={styles.message}>{message}</p>
      {waysOutHere.length > 0 && (
        <div className={styles.actions}>
          {waysOutHere.map(({ label, change, isPrimary }) => (
            <Fragment key={label}>
              {renderSearch({
                search: { ...search, ...change },
                className: cx(
                  button(isPrimary ? { variant: "primary" } : undefined),
                  styles.action,
                ),
                children: label,
              })}
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
};
