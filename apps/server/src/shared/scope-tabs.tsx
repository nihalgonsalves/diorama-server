import { type ListScope, listScopes } from "@diorama-server/core/dioramas/diorama-store";
import type { MouseEvent, ReactNode } from "react";

import { css } from "#styled-system/css";

import { opensElsewhere } from "./links.ts";
import { scopeLabel, scopeName } from "./list-search.ts";
import { tabStyles } from "./tabs.ts";

const styles = {
  ...tabStyles,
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
  moreTabs,
}: {
  scope: ListScope | undefined;
  scopes?: readonly ListScope[] | undefined;
  orgName: string | undefined;
  hrefFor: ((scope: ListScope) => string) | undefined;
  onPick: (scope: ListScope) => void;
  onPreview?: ((scope: ListScope) => void) | undefined;
  moreTabs?: ReactNode;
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
      {moreTabs}
    </ul>
  </nav>
);
