export const docsPath = "/docs";

export const isDocsPath = (path: string) => path === docsPath || path.startsWith(`${docsPath}/`);
