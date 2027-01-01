import { isValidElement, type ReactNode } from "react";

import { css, cx } from "#styled-system/css";

import { CopyField } from "../browser/copy-field.tsx";

const promptStyle = cx("not-prose", css({ marginBlock: "6" }));

const textIn = (node: ReactNode): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textIn).join("");
  return isValidElement<{ children?: ReactNode }>(node) ? textIn(node.props.children) : "";
};

export const Prompt = ({ children }: { children?: ReactNode }) => (
  <div className={promptStyle}>
    <CopyField kind="prompt" value={textIn(children).replaceAll(/\s+/g, " ").trim()} />
  </div>
);
