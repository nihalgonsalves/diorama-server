import { css } from "#styled-system/css";
import { vstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import illustration from "../assets/lost-box.svg?inline";
import { AppFrame } from "../components/app-page.tsx";

const styles = {
  content: vstack({ gap: "4", paddingBlock: "8", textAlign: "center" }),
  heading: css({
    margin: "0",
    fontSize: "heading-lg",
    lineHeight: "heading-lg",
    fontWeight: "semibold",
  }),
  message: css({ margin: "0", color: "text-secondary" }),
};

export default function NotFoundPage() {
  return (
    <AppFrame title="Not found" width="narrow">
      <div className={styles.content}>
        <img src={illustration} width="244" height="208" alt="" />
        <h1 className={styles.heading}>Not found</h1>
        <p className={styles.message}>This page doesn’t exist, or it isn’t shared with you.</p>
        <a href="/" className={button({ variant: "primary" })}>
          Go to your library
        </a>
      </div>
    </AppFrame>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
