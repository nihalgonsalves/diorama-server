const spacesAndInvisible = /[\s\u2800\p{C}\p{Default_Ignorable_Code_Point}]+/gu;
const maxNameLength = 80;

export const onOneLine = (text: string) =>
  text.replaceAll(spacesAndInvisible, " ").trim().toWellFormed();

export const authorLabel = (name: string) => onOneLine(name).slice(0, maxNameLength).toWellFormed();

export const displayName = (name: string | null) => authorLabel(name ?? "") || null;

export const inQuotes = (name: string) => `“${name.replaceAll(/["“”]/g, "'")}”`;

export const withoutQuotes = (label: string) => label.replace(/^“(.*)”$/s, "$1");
