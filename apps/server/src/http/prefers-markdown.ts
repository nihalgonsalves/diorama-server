import { isMarkdownPreferred } from "fumadocs-core/negotiation";

const markdownMediaTypes = ["text/markdown", "text/x-markdown"];

export const prefersMarkdown = (request: Request) =>
  isMarkdownPreferred(request, { markdownMediaTypes });
