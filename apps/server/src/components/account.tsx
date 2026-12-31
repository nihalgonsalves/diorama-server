import { adminPath } from "@diorama-server/core/orgs/org-paths";
import { LogOut, ShieldCheck, UserRound } from "lucide-react";

import { css, cx } from "#styled-system/css";
import { vstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { signedInPageContext } from "../http/page-context.ts";
import { focusRing } from "../shared/focus-ring.ts";
import { iconStyle } from "../shared/icon.ts";
import { menuStyles } from "../shared/menu.ts";
import { popoverStyle } from "../shared/popover.ts";
import { accountPath } from "../shared/shell.ts";

const menuId = "account-menu";

const styles = {
  trigger: cx(
    button({ size: "icon" }),
    css({
      width: "8",
      borderRadius: "full",
      borderColor: "border-ghost",
      background: "background-avatar",
      color: "text-on-avatar",
      _hover: {
        background:
          "[color-mix(in oklch, var(--color-background-avatar), var(--color-text-on-avatar) 12%)]",
      },
      anchorName: "--account-menu",
    }),
  ),
  menu: cx(
    popoverStyle,
    vstack({ alignItems: "stretch", gap: "0" }),
    css({
      minWidth: "[14rem]",
      maxWidth: "[20rem]",
      marginInline: "0",
      padding: "2",
      positionAnchor: "--account-menu",
      positionArea: "bottom span-left",
    }),
  ),
  label: css({
    paddingBlock: "1",
    paddingInline: "3",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
  }),
  name: css({ paddingInline: "3", fontWeight: "medium", truncate: true }),
  account: cx(
    menuStyles.item,
    menuStyles.linkItem,
    css({ _hover: { background: "background-secondary" }, _focusVisible: focusRing }),
  ),
  signOut: cx(
    menuStyles.item,
    css({
      width: "full",
      borderStyle: "none",
      background: "background-ghost",
      color: "text-primary",
      font: "inherit",
      textAlign: "start",
      _hover: { background: "background-secondary" },
      _focusVisible: focusRing,
    }),
  ),
};

const AdminLink = async () => {
  const { data, ...session } = signedInPageContext();
  return (await data.adminAccess(session)).outcome === "not-found" ? null : (
    <a href={adminPath(session.principal.orgSlug)} className={styles.account}>
      <ShieldCheck className={iconStyle} />
      Admin
    </a>
  );
};

export const Account = ({ name }: { name: string }) => (
  <>
    <button
      type="button"
      className={styles.trigger}
      aria-label="Account"
      title={name}
      popoverTarget={menuId}
    >
      {name.at(0)?.toUpperCase()}
    </button>
    <div id={menuId} popover="auto" className={styles.menu}>
      <div className={styles.label}>Signed in as</div>
      <div className={styles.name} title={name}>
        {name}
      </div>
      <div className={menuStyles.separator} />
      <a href={accountPath} className={styles.account}>
        <UserRound className={iconStyle} />
        Account
      </a>
      <AdminLink />
      <form method="post" action="/auth/logout">
        <button type="submit" className={styles.signOut}>
          <LogOut className={iconStyle} />
          Sign out
        </button>
      </form>
    </div>
  </>
);
