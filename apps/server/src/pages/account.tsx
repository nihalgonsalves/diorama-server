import { typeId } from "@diorama-server/core/type-ids";
import type { PageProps } from "waku/router";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";

import { ConnectedApps } from "../browser/account/connected-apps.tsx";
import { DeleteAccount } from "../browser/account/delete-account.tsx";
import { SignedInBrowsers } from "../browser/account/signed-in-browsers.tsx";
import { PersonLabel } from "../browser/sharing/person-label.tsx";
import { HomeCrumbs } from "../browser/shell/home-crumbs.tsx";
import { withVisibleCharacters } from "../browser/visible-characters.ts";
import { AppPage } from "../components/app-page.tsx";
import { signedInPageContext } from "../http/page-context.ts";
import { pillStyle } from "../shared/pill.ts";
import { CardRow, CardRows, Section } from "../shared/section.tsx";
import { confirmedAnotherAccount } from "../shared/shell.ts";

const styles = {
  person: hstack({ gap: "3" }),
  label: css({ color: "text-secondary", fontSize: "text-xs", lineHeight: "text-xs" }),
  groups: css({
    display: "flex",
    flexWrap: "wrap",
    gap: "2",
    padding: "0",
    marginTop: "1",
    marginBottom: "0",
    listStyle: "none",
  }),
  group: cx(pillStyle, css({ maxWidth: "full", overflowWrap: "anywhere" })),
};

const roleNames = { admin: "Admin", member: "Member" } as const;

export default async function AccountPage({ query }: PageProps<"/account">) {
  const { appName, principal, orgRole, sessionIdHash, data, mcpUrl, accountDeletion } =
    signedInPageContext();
  const { id, name, email, subject, groups } = principal;
  const [apps, browsers] = await Promise.all([
    data.connectedApps(principal),
    data.signedInBrowsers(principal, sessionIdHash),
  ]);
  const now = Temporal.Now.instant().toString();
  return (
    <AppPage
      title="Account"
      heading="Account"
      breadcrumb={<HomeCrumbs appName={appName} orgSlug={principal.orgSlug} title="Account" />}
      width="narrow"
      principal={principal}
    >
      <Section heading="Profile" note="From your single sign-on">
        <CardRows>
          <CardRow>
            <div className={styles.person}>
              <PersonLabel
                person={{
                  user_id: typeId("usr", id),
                  name: name ?? (email ? undefined : subject),
                  email,
                }}
              />
            </div>
          </CardRow>
          <CardRow>
            <div className={styles.label}>Role</div>
            {roleNames[orgRole]}
          </CardRow>
          {groups.length > 0 && (
            <CardRow>
              <div className={styles.label}>Groups</div>
              <ul className={styles.groups} aria-label="Groups">
                {groups.map((group) => (
                  <li key={group} className={styles.group}>
                    <bdi>{withVisibleCharacters(group)}</bdi>
                  </li>
                ))}
              </ul>
            </CardRow>
          )}
        </CardRows>
      </Section>
      <ConnectedApps appName={appName} apps={apps} mcpUrl={mcpUrl.href} now={now} />
      <SignedInBrowsers appName={appName} browsers={browsers} now={now} />
      {accountDeletion === "offered" && (
        <DeleteAccount
          hasConfirmedAnotherAccount={
            new URLSearchParams(query).get("deletion") === confirmedAnotherAccount
          }
        />
      )}
    </AppPage>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
