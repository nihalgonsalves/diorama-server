/** A page load can take one request for each of a version's files. */
export const contentRequestLimit = { requests: 500, periodSeconds: 10 } as const;
