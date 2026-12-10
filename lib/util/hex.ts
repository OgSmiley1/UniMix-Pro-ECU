export const hex = (n: number, pad = 2): string =>
  n.toString(16).toUpperCase().padStart(pad, '0');

export function bytesToHex(b: Uint8Array | number[]): string {
  return Array.from(b).map((x) => hex(x & 0xff)).join('');
}

export function hexToBytes(s: string): Uint8Array {
  const clean = s.replace(/\s+/g, '');
  if (clean.length % 2) throw new Error(`Odd hex length: ${s}`);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    const b = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(b)) throw new Error(`Bad hex: ${s}`);
    out[i] = b;
  }
  return out;
}

export const asciiEncode = (s: string): Uint8Array =>
  new TextEncoder().encode(s);

export const asciiDecode = (b: Uint8Array): string =>
  new TextDecoder('ascii').decode(b);
