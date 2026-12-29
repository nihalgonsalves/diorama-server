import { Dialog } from "@base-ui/react/dialog";
import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";

import { css, cx } from "#styled-system/css";
import { flex } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { dialogStyles } from "../../shared/dialog.ts";
import { iconStyle } from "../../shared/icon.ts";
import { CopyAddress } from "../copy-address.tsx";

const pluginsUrl = "https://chatgpt.com/plugins";

const styles = {
  title: cx(dialogStyles.title, css({ marginBottom: "0" })),
  steps: flex({ direction: "column", gap: "6", margin: "0", padding: "0", listStyle: "none" }),
  step: flex({ gap: "3" }),
  number: css({
    display: "grid",
    placeItems: "center",
    flexShrink: "0",
    width: "6",
    height: "6",
    borderRadius: "full",
    background: "background-tertiary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
    fontWeight: "medium",
  }),
  content: flex({
    direction: "column",
    align: "flex-start",
    gap: "2",
    flex: "1",
    minWidth: "0",
  }),
  heading: css({ fontWeight: "medium" }),
  text: css({ margin: "0", color: "text-secondary" }),
};

const Step = ({
  number,
  heading,
  children,
}: {
  number: number;
  heading: string;
  children: ReactNode;
}) => (
  <li className={styles.step}>
    <span className={styles.number} aria-hidden="true">
      {number}
    </span>
    <div className={styles.content}>
      <div className={styles.heading}>{heading}</div>
      {children}
    </div>
  </li>
);

export const ConnectChatGpt = ({ mcpUrl, onClose }: { mcpUrl: string; onClose: () => void }) => (
  <Dialog.Root
    open
    onOpenChange={(open) => {
      if (!open) onClose();
    }}
  >
    <Dialog.Portal>
      <Dialog.Backdrop className={dialogStyles.backdrop} />
      <Dialog.Popup className={dialogStyles.wideDialog}>
        <Dialog.Title className={styles.title}>Connect ChatGPT</Dialog.Title>
        <ol className={styles.steps}>
          <Step number={1} heading="Copy the server address">
            <CopyAddress address={mcpUrl} />
          </Step>
          <Step number={2} heading="Add it in ChatGPT">
            <p className={styles.text}>
              In Plugins, choose <strong>Add</strong>, then <strong>Add custom MCP server</strong>.
              Paste the address and keep OAuth selected.
            </p>
            <a className={button()} href={pluginsUrl} target="_blank" rel="noopener noreferrer">
              Open ChatGPT Plugins
              <ExternalLink className={iconStyle} aria-hidden="true" />
            </a>
          </Step>
          <Step number={3} heading="Connect and sign in">
            <p className={styles.text}>
              Create the plugin, choose <strong>Connect</strong>, and allow access.
            </p>
          </Step>
        </ol>
        <div className={dialogStyles.actions}>
          <Dialog.Close className={button()}>Done</Dialog.Close>
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
);
