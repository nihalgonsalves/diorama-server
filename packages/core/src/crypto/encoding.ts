const encoder = new TextEncoder();

export const toBase64Url = (bytes: Uint8Array) =>
  bytes.toBase64({ alphabet: "base64url", omitPadding: true });

/** Rejects encodings with non-zero unused trailing bits, which decoders accept as the same bytes. */
export const isCanonicalBase64Url = (value: string) => {
  try {
    const bytes = Uint8Array.fromBase64(value, {
      alphabet: "base64url",
      lastChunkHandling: "loose",
    });
    return toBase64Url(bytes) === value;
  } catch {
    return false;
  }
};

const strictDecoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export const utf8 = {
  encode: (text: string) => encoder.encode(text),
  /** `undefined` unless the bytes are UTF-8. A BOM is kept, so the text encodes back to the same bytes. */
  decode: (bytes: Uint8Array) => {
    try {
      return strictDecoder.decode(bytes);
    } catch {
      return undefined;
    }
  },
};
