import { contentEndpoints } from "@diorama-server/core/content/content-hosts";
import { utf8 } from "@diorama-server/core/crypto/encoding";
import { parentOriginAttribute } from "@diorama-server/protocol/runtime";

// Without `crossorigin`, browsers send no cookies for the manifest, so it would be refused.
const manifestLink = `<link rel="manifest" href="${contentEndpoints.webAppManifest}" crossorigin="use-credentials">`;

/**
 * Origins are URL-serialized and the paths are our own path and query, so none carries characters
 * to escape in an attribute.
 *
 * Pages get the newest runtime and theme. Once there is a second major version, the injected one
 * must be the one the page was written against, since the runtime sets `diorama` first: read it
 * from the version's `diorama.json`, never from the HTML.
 */
export const pageTags = ({
  themeHref,
  runtimeSrc,
  parentOrigin,
  installable,
}: {
  themeHref: string;
  runtimeSrc: string;
  parentOrigin: string | undefined;
  installable: boolean;
}) =>
  utf8.encode(
    (installable ? manifestLink : "") +
      `<link rel="stylesheet" href="${themeHref}">` +
      (parentOrigin === undefined
        ? `<script src="${runtimeSrc}"></script>`
        : `<script src="${runtimeSrc}" ${parentOriginAttribute}="${parentOrigin}"></script>`),
  );
const scannedBytes = 1024;
// Decoded one byte per character, so match lengths are byte offsets; a BOM and doctype are ASCII.
const leadingDoctype = /^(?:\xEF\xBB\xBF)?\s*(?:<!doctype[^>]*>)?/i;
const singleByte = new TextDecoder("windows-1252");

/** The tags first, after any doctype so the page keeps its rendering mode; bytes stay as stored. */
export const withPageTags = (body: ReadableStream<Uint8Array>, tags: Uint8Array) => {
  let head = new Uint8Array(0);
  let injected = false;
  const inject = (controller: TransformStreamDefaultController<Uint8Array>) => {
    const at = leadingDoctype.exec(singleByte.decode(head))?.[0].length ?? 0;
    controller.enqueue(head.subarray(0, at));
    controller.enqueue(tags);
    controller.enqueue(head.subarray(at));
    injected = true;
  };
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform: (chunk, controller) => {
        if (injected) {
          controller.enqueue(chunk);
          return;
        }
        const joined = new Uint8Array(head.byteLength + chunk.byteLength);
        joined.set(head);
        joined.set(chunk, head.byteLength);
        head = joined;
        if (head.byteLength >= scannedBytes) inject(controller);
      },
      flush: (controller) => {
        if (!injected) inject(controller);
      },
    }),
  );
};
