export const projectSiteUrl = new URL("https://diorama.town");

export const isProjectSite = (url: URL) => url.origin === projectSiteUrl.origin;
