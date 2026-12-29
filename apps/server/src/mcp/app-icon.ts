import appDataUrl from "./app-icon.png?inline";
import libraryDataUrl from "./library-icon.png?inline";

/** Claude takes only inline PNG or JPEG icons of up to 10 KB. */
const pngIcon = (src: string) => ({ src, mimeType: "image/png", sizes: ["128x128"] });

export const appIcon = pngIcon(appDataUrl);
export const libraryIcon = pngIcon(libraryDataUrl);
