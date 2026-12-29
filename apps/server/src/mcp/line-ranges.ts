/** About 64k tokens: what one read returns at most. */
const maxReadCharacters = 256 * 1024;

type LineRange =
  | { outcome: "past-end"; totalLines: number }
  | {
      outcome: "read";
      text: string;
      totalLines: number;
      lines: number;
      nextOffset: number | undefined;
      nextColumn: number | undefined;
    };

const isHighSurrogate = (code: number) => code >= 0xd8_00 && code <= 0xdb_ff;

export const readLines = (
  text: string,
  { offset, column, limit }: { offset: number; column: number; limit?: number | undefined },
): LineRange => {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const totalLines = lines.length;
  const start = offset - 1;
  const firstLine = lines[start] ?? "";
  if ((start > 0 && start >= totalLines) || (column > 0 && column >= firstLine.length)) {
    return { outcome: "past-end", totalLines };
  }
  const stop = Math.min(totalLines, limit === undefined ? totalLines : start + limit);
  const read = (part: string, lineCount: number, end: number, nextColumn?: number) => ({
    outcome: "read" as const,
    text: part,
    totalLines,
    lines: lineCount,
    nextOffset: nextColumn === undefined ? (end < totalLines ? end + 1 : undefined) : offset,
    nextColumn,
  });
  if (start >= stop) return read("", 0, start);

  const first = firstLine.slice(column);
  if (first.length > maxReadCharacters) {
    const cut = isHighSurrogate(first.charCodeAt(maxReadCharacters - 1))
      ? maxReadCharacters - 1
      : maxReadCharacters;
    return read(first.slice(0, cut), 1, start, column + cut);
  }
  let part = first;
  let end = start + 1;
  for (const line of lines.slice(end, stop)) {
    if (part.length + line.length > maxReadCharacters) break;
    part += line;
    end += 1;
  }
  return read(part, end - start, end);
};
