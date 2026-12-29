import { css } from "#styled-system/css";

const pieceStyle = css({
  animation: "[appear 0.2s backwards]",
  _motionReduce: { animation: "[none]" },
});

const paces = {
  letter: { split: (text: string) => text.split(/(?=.)/u), seconds: 0.035 },
  word: { split: (text: string) => text.split(/(?<= )/), seconds: 0.09 },
};

/** Only for text that first appears in the browser: the page's policy refuses served styles. */
export const RevealedText = ({ text, by }: { text: string; by: keyof typeof paces }) => {
  const { split, seconds } = paces[by];
  return split(text).map((piece, index) => (
    // oxlint-disable-next-line react/no-array-index-key -- pieces can repeat, and never move
    <span key={index} className={pieceStyle} style={{ animationDelay: `${index * seconds}s` }}>
      {piece}
    </span>
  ));
};
