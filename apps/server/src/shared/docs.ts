export const docsPath = "/docs";

export const selfHostingDocsPath = `${docsPath}/explanation/self-hosting/teams`;

export const connectDocsPath = `${docsPath}/how-to/connect`;

export const chooseAppDocsPath = `${connectDocsPath}#choose-your-app`;

export const fileTransferDocsPath = `${connectDocsPath}#let-your-agent-upload-files`;

export const isDocsPath = (path: string) => path === docsPath || path.startsWith(`${docsPath}/`);

const indexMarkdownPath = `${docsPath}/index.md`;

export const docsMarkdownPath = (pagePath: string) =>
  pagePath === docsPath ? indexMarkdownPath : `${pagePath}.md`;

export const docsPagePath = (path: string) =>
  path === indexMarkdownPath ? docsPath : path.replace(/\.md$/, "");
