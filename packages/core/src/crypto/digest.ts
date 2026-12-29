export const sha256Hex = async (content: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", content)).toHex();
