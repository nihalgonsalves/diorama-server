import { type ListScope, listScopes } from "@diorama-server/core/dioramas/diorama-store";
import type { MouseEvent } from "react";

import { css } from "#styled-system/css";
import { flex } from "#styled-system/patterns";

import { focusRing } from "./focus-ring.ts";
import { opensElsewhere } from "./links.ts";
import { scopeLabel, scopeName } from "./list-search.ts";

const styles = {
  tabs: flex({
    gap: "6",
    padding: "0",
    marginTop: "0",
    marginBottom: "4",
    listStyle: "none",
    borderBottomWidth: "regular",
    borderBottomStyle: "solid",
    borderBottomColor: "border-secondary",
    _narrow: { columnGap: "3", rowGap: "0", flexWrap: "wrap", marginBottom: "3" },
  }),
  item: css({
    flexShrink: "0",
    maxWidth: "full",
    "&:last-child": { flexShrink: "1", minWidth: "0" },
  }),
  tab: css({
    display: "block",
    position: "relative",
    maxWidth: "full",
    paddingBlock: "2",
    paddingInline: "0",
    borderStyle: "none",
    borderRadius: "sm",
    background: "background-ghost",
    color: "text-secondary",
    font: "inherit",
    fontSize: "text-md",
    lineHeight: "text-md",
    fontWeight: "medium",
    textDecoration: "none",
    cursor: "pointer",
    _hover: { color: "text-primary" },
    _focusVisible: focusRing,
    _narrow: { paddingBlock: "3", fontSize: "text-sm", lineHeight: "text-sm" },
    "&[aria-current]": {
      color: "text-primary",
      _after: {
        content: "''",
        position: "absolute",
        insetInline: "0",
        bottom: "0",
        borderBottomWidth: "thick",
        borderBottomStyle: "solid",
        borderBottomColor: "border-current",
      },
    },
  }),
  label: css({ display: "block", truncate: true }),
  detail: css({ _narrow: { srOnly: true } }),
};

export const ScopeTabs = ({
  scope: current,
  scopes = listScopes,
  orgName,
  hrefFor,
  onPick,
  onPreview,
}: {
  scope: ListScope;
  scopes?: readonly ListScope[] | undefined;
  orgName: string | undefined;
  hrefFor: ((scope: ListScope) => string) | undefined;
  onPick: (scope: ListScope) => void;
  onPreview?: ((scope: ListScope) => void) | undefined;
}) => (
  <nav aria-label="Lists">
    <ul className={styles.tabs}>
      {scopes.map((scope) => {
        const { label, detail } = scopeLabel(scope, orgName);
        const isCurrent = scope === current;
        const content = (
          <span className={styles.label} title={detail && scopeName(scope, orgName)}>
            {label}
            {detail !== undefined && <span className={styles.detail}> {detail}</span>}
          </span>
        );
        return (
          <li key={scope} className={styles.item}>
            {hrefFor ? (
              <a
                href={hrefFor(scope)}
                className={styles.tab}
                aria-current={isCurrent ? "page" : undefined}
                onClick={(event: MouseEvent) => {
                  if (opensElsewhere(event)) return;
                  event.preventDefault();
                  onPick(scope);
                }}
              >
                {content}
              </a>
            ) : (
              <button
                type="button"
                className={styles.tab}
                aria-current={isCurrent ? "true" : undefined}
                onPointerEnter={() => {
                  onPreview?.(scope);
                }}
                onFocus={() => {
                  onPreview?.(scope);
                }}
                onClick={() => {
                  onPick(scope);
                }}
              >
                {content}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  </nav>
);
