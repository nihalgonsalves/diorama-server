const emojiOrInvisible =
  /(\p{RGI_Emoji})|[[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]--[\n\t]]/gv;

export const withVisibleCharacters = (text: string) =>
  text.replaceAll(
    emojiOrInvisible,
    (found, emoji?: string) =>
      emoji ?? `[U+${(found.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}]`,
  );

const longBlankRun = /([\s\u2800]{8,})/u;

/** Counts long runs of blanks, as they can push what follows out of sight. */
export const splitLongBlanks = (text: string) => {
  let nextStart = 0;
  return text.split(longBlankRun).map((part, index) => {
    const start = nextStart;
    nextStart += part.length;
    return index % 2 === 0 ? { start, text: part } : { start, blanks: part.length };
  });
};
