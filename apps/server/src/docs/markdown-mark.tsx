import { css } from "#styled-system/css";

const markStyle = css({ width: "6", height: "auto" });

/** From https://github.com/dcurtis/markdown-mark, which is in the public domain. */
export const MarkdownMark = () => (
  <svg className={markStyle} viewBox="0 0 208 128" fill="currentColor" aria-hidden="true">
    <rect
      width="198"
      height="118"
      x="5"
      y="5"
      ry="10"
      fill="none"
      stroke="currentColor"
      strokeWidth="10"
    />
    <path d="M30 98V30h20l20 25 20-25h20v68H90V59L70 84 50 59v39zm125 0l-30-33h20V30h20v35h20z" />
  </svg>
);
