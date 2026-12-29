import iconDataUrl from "./app-icon.png?inline";

/** For MCP clients: Claude takes only inline PNG or JPEG icons of up to 10 KB. */
export const appIcon = { src: iconDataUrl, mimeType: "image/png", sizes: ["128x128"] };
