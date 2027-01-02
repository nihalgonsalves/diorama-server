import { useQuery } from "@tanstack/react-query";
import { useSetAtom } from "jotai";
import { useEffect } from "react";

import { css, cx } from "#styled-system/css";

import { scopesIn } from "../../shared/list-search.ts";
import { ScopeTabs } from "../../shared/scope-tabs.tsx";
import { statusStyle } from "../../shared/status.ts";
import { tabStyles } from "../../shared/tabs.ts";
import { SpaceRows } from "../spaces/space-rows.tsx";
import { withVisibleCharacters } from "../visible-characters.ts";

import { spaceListOptions } from "./diorama-list-query.ts";
import { listScreenStyle, useListContext } from "./list-screen.ts";
import { updateListContext } from "./model-context.ts";
import { useChatGptOpenInAppUrl } from "./open-in-app.ts";
import { listSearchAtom, screenAtom, type ViewSearch } from "./state.ts";

const styles = {
  open: css({
    padding: "0",
    border: "none",
    background: "[none]",
    font: "inherit",
    cursor: "pointer",
    textAlign: "start",
  }),
};

export const SpacesTab = ({ isCurrent = false }: { isCurrent?: boolean }) => {
  const setScreen = useSetAtom(screenAtom);
  return (
    <li className={tabStyles.item}>
      <button
        type="button"
        className={tabStyles.tab}
        aria-current={isCurrent ? "true" : undefined}
        onClick={() => {
          setScreen({ kind: "spaces" });
        }}
      >
        Spaces
      </button>
    </li>
  );
};

export const SpacesScreen = () => {
  const setScreen = useSetAtom(screenAtom);
  const setSearch = useSetAtom(listSearchAtom);
  const { data: list, isError } = useQuery(spaceListOptions);

  useEffect(() => {
    updateListContext(["The person is looking at their list of spaces, in the view."]).catch(
      console.error,
    );
  }, []);
  useListContext();
  useChatGptOpenInAppUrl(list?.spaces_url);

  const show = (search: Pick<ViewSearch, "scope" | "space">) => {
    setSearch({ query: undefined, archived: false, ...search });
    setScreen({ kind: "list", tellModel: true });
  };

  return (
    <section aria-label="Spaces" className={listScreenStyle}>
      <ScopeTabs
        scope={undefined}
        scopes={scopesIn({ kind: "team" })}
        orgName={undefined}
        hrefFor={undefined}
        onPick={(scope) => {
          show({ scope });
        }}
        moreTabs={<SpacesTab isCurrent />}
      />
      {isError && (
        <p role="alert" className={statusStyle}>
          Your spaces couldn’t be loaded.
        </p>
      )}
      {list ? (
        <SpaceRows
          list={list}
          orgName={withVisibleCharacters(list.org_name)}
          controlsFor={({ id, name }) => ({
            renderLink: ({ className, children }) => (
              <button
                type="button"
                className={cx(styles.open, className)}
                onClick={() => {
                  show({ scope: "direct", space: { id, name } });
                }}
              >
                {children}
              </button>
            ),
          })}
        />
      ) : (
        !isError && <p className={statusStyle}>Loading…</p>
      )}
    </section>
  );
};
