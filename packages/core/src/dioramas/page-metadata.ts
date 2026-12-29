import { Parser } from "htmlparser2";

import { contentTypeFor } from "./content-types.ts";
import { pageDetailCharacterLimits as limits } from "./diorama-limits.ts";
import { dioramaPathOf } from "./diorama-paths.ts";
import type { VersionFile } from "./diorama-store.ts";

export type PageMetadata = {
  title?: string | undefined;
  description?: string | undefined;
  thumbnailPath?: string | undefined;
};

const untitled = "Untitled";

export const displayTitle = (page: PageMetadata) => page.title ?? untitled;

export const thumbnailLimits = {
  maxBytes: 1024 * 1024,
  formats: "PNG, JPEG, WebP, AVIF, GIF or SVG",
};

const thumbnailContentTypes = new Set(
  ["png", "jpeg", "webp", "avif", "gif", "svg"].map((extension) => contentTypeFor(`.${extension}`)),
);

const metaFields = {
  description: "description",
  "og:title": "ogTitle",
  "og:description": "ogDescription",
  "og:image": "ogImage",
} as const;

type MetaKey = keyof typeof metaFields;
type Field = "title" | (typeof metaFields)[MetaKey];

const isMetaKey = (key: string): key is MetaKey => Object.hasOwn(metaFields, key);

type Span = { start: number; end: number };

type Places = {
  insertAt: number;
  title?: { text: Span; end: number };
  description?: Span;
  ogImage: Span[];
};

/** The parser searches all open elements for each tag, so without a limit its work is quadratic. */
const maxScannedDepth = 64;

/**
 * Like `document.title`, this uses the first <title> outside SVG and MathML. The scan stops at the
 * first element that is nested deeper than `maxScannedDepth`.
 */
const scanFields = (html: string) => {
  const fields: Partial<Record<Field, string>> = {};
  const places: Places = { insertAt: 0, ogImage: [] };
  let insertAfter: "doctype" | "html" | "head" | undefined;
  let depth = 0;
  let foreignDepth = 0;
  let titleText: string | undefined;
  let titleStart = 0;
  const parser = new Parser(
    {
      onprocessinginstruction: (name) => {
        if (name.toLowerCase() === "!doctype" && insertAfter === undefined) {
          insertAfter = "doctype";
          places.insertAt = parser.endIndex + 1;
        }
      },
      onopentag: (name, attributes) => {
        depth += 1;
        if (depth > maxScannedDepth) {
          parser.pause();
          return;
        }
        if (name === "svg" || name === "math" || foreignDepth > 0) {
          foreignDepth += 1;
          return;
        }
        if ((name === "html" || name === "head") && insertAfter !== "head") {
          insertAfter = name;
          places.insertAt = parser.endIndex + 1;
        }
        if (name === "title" && fields.title === undefined) {
          titleText = "";
          titleStart = parser.endIndex + 1;
        }
        const content = attributes["content"];
        const key = (attributes["name"] ?? attributes["property"])?.toLowerCase();
        if (name === "meta" && (key === "og:image" || key?.startsWith("og:image:"))) {
          places.ogImage.push({ start: parser.startIndex, end: parser.endIndex + 1 });
        }
        if (name !== "meta" || content === undefined || key === undefined || !isMetaKey(key)) {
          return;
        }
        if (key === "description" && places.description === undefined) {
          places.description = { start: parser.startIndex, end: parser.endIndex + 1 };
        }
        fields[metaFields[key]] ??= content;
      },
      ontext: (text) => {
        if (titleText !== undefined) titleText += text;
      },
      onclosetag: (name, isImplied) => {
        depth -= 1;
        if (foreignDepth > 0) {
          foreignDepth -= 1;
          return;
        }
        if (name === "title" && titleText !== undefined) {
          fields.title = titleText;
          titleText = undefined;
          if (!isImplied) {
            places.title = {
              text: { start: titleStart, end: parser.startIndex },
              end: parser.endIndex + 1,
            };
          }
        }
      },
    },
    { decodeEntities: true },
  );
  parser.end(html);
  return { fields, places };
};

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Cuts the text to `maxLength` graphemes. Reads only a bounded prefix. */
const clean = (text: string | undefined, maxLength: number) => {
  const collapsed = text
    ?.trimStart()
    .slice(0, maxLength * 16)
    .replaceAll(/\s+/g, " ")
    .trim();
  if (!collapsed) return undefined;
  let kept = "";
  let count = 0;
  for (const { segment } of graphemes.segment(collapsed)) {
    if (count === maxLength) break;
    kept += segment;
    count += 1;
  }
  return kept.trimEnd();
};

const thumbnailOf = (
  reference: string,
  files: readonly VersionFile[],
): { thumbnailPath?: string; warning?: string } => {
  const path = dioramaPathOf(reference);
  const file = files.find((candidate) => candidate.path === path);
  if (!file) {
    return {
      warning: `og:image isn't a file of this version, so listings show a title card instead of a thumbnail. Give a path relative to index.html.`,
    };
  }
  if (!thumbnailContentTypes.has(file.contentType) || file.size > thumbnailLimits.maxBytes) {
    return {
      warning: `og:image ${file.path} must be a ${thumbnailLimits.formats} file of at most ${thumbnailLimits.maxBytes / 1024 / 1024} MiB, so listings show a title card instead of a thumbnail.`,
    };
  }
  return { thumbnailPath: file.path };
};

export const readPageMetadata = (html: string, files: readonly VersionFile[]) => {
  const { fields } = scanFields(html);
  const warnings: string[] = [];
  const title =
    clean(fields.title, limits.titleLength) ?? clean(fields.ogTitle, limits.titleLength);
  if (title === undefined) {
    warnings.push(`index.html has no <title>, so the diorama is listed as "${untitled}".`);
  }
  const description =
    clean(fields.description, limits.descriptionLength) ??
    clean(fields.ogDescription, limits.descriptionLength);
  if (description === undefined) {
    warnings.push(
      `index.html has no <meta name="description">, so listings show no description. Give it one sentence.`,
    );
  }
  const thumbnail = fields.ogImage === undefined ? {} : thumbnailOf(fields.ogImage.trim(), files);
  if (thumbnail.warning !== undefined) warnings.push(thumbnail.warning);
  const metadata: PageMetadata = {
    title,
    description,
    thumbnailPath: thumbnail.thumbnailPath,
  };
  return { metadata, warnings };
};

const escapeText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const escapeAttribute = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

const at = (position: number, text: string) => ({ start: position, end: position, text });

/** An empty description or image path removes its meta elements. */
export const rewritePageDetails = (
  html: string,
  {
    title,
    description,
    imagePath,
  }: {
    title?: string | undefined;
    description?: string | undefined;
    imagePath?: string | undefined;
  },
) => {
  const { places } = scanFields(html);
  // The sort is stable: insertions at one position stay in push order.
  const replacements: (Span & { text: string })[] = [];
  if (title !== undefined) {
    replacements.push(
      places.title === undefined
        ? at(places.insertAt, `<title>${escapeText(title)}</title>`)
        : { ...places.title.text, text: escapeText(title) },
    );
  }
  if (description !== undefined) {
    const meta =
      description === ""
        ? ""
        : `<meta name="description" content="${escapeAttribute(description)}">`;
    replacements.push(
      places.description === undefined
        ? at(places.title?.end ?? places.insertAt, meta)
        : { ...places.description, text: meta },
    );
  }
  if (imagePath !== undefined) {
    const meta =
      imagePath === "" ? "" : `<meta property="og:image" content="${escapeAttribute(imagePath)}">`;
    const [first, ...others] = places.ogImage;
    replacements.push(
      first === undefined
        ? at(places.description?.end ?? places.title?.end ?? places.insertAt, meta)
        : { ...first, text: meta },
    );
    for (const { start, end } of others) replacements.push({ start, end, text: "" });
  }
  const parts: string[] = [];
  let copiedTo = 0;
  for (const { start, end, text } of replacements.toSorted((a, b) => a.start - b.start)) {
    parts.push(html.slice(copiedTo, start), text);
    copiedTo = end;
  }
  parts.push(html.slice(copiedTo));
  return parts.join("");
};
