/** Crockford's alphabet in lowercase, which leaves out i, l, o and u. */
export const base32Alphabet = "0123456789abcdefghjkmnpqrstvwxyz";

export const toBase32 = (value: bigint, length: number) =>
  Array.from({ length }, (_, index) => {
    const shift = BigInt(5 * (length - 1 - index));
    return base32Alphabet[Number((value >> shift) & 31n)];
  }).join("");
