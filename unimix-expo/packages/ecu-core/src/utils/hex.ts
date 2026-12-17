export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export const toHex2 = (n: number): string => (n & 0xff).toString(16).toUpperCase().padStart(2, '0');

/** "41 0C 1A F8" or "410C1AF8" -> [0x41, 0x0c, 0x1a, 0xf8]. Non-hex lines return []. */
export function parseHexBytes(line: string): number[] {
  const compact = line.replace(/\s+/g, '');
  if (compact.length === 0 || compact.length % 2 !== 0 || !/^[0-9A-Fa-f]+$/.test(compact)) {
    return [];
  }
  const out: number[] = [];
  for (let i = 0; i < compact.length; i += 2) {
    out.push(parseInt(compact.slice(i, i + 2), 16));
  }
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Binary string -> base64. Pure JS because React Native has no Buffer by default. */
export function base64Encode(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 3) {
    const a = input.charCodeAt(i);
    const b = i + 1 < input.length ? input.charCodeAt(i + 1) : NaN;
    const c = i + 2 < input.length ? input.charCodeAt(i + 2) : NaN;
    const triple = (a << 16) | ((Number.isNaN(b) ? 0 : b) << 8) | (Number.isNaN(c) ? 0 : c);
    out += B64[(triple >> 18) & 63] + B64[(triple >> 12) & 63];
    out += Number.isNaN(b) ? '=' : B64[(triple >> 6) & 63];
    out += Number.isNaN(c) ? '=' : B64[triple & 63];
  }
  return out;
}

/** base64 -> binary string. */
export function base64Decode(input: string): string {
  const clean = input.replace(/[^A-Za-z0-9+/]/g, '');
  let out = '';
  for (let i = 0; i < clean.length; i += 4) {
    const n0 = B64.indexOf(clean[i]);
    const n1 = B64.indexOf(clean[i + 1]);
    const n2 = i + 2 < clean.length ? B64.indexOf(clean[i + 2]) : -1;
    const n3 = i + 3 < clean.length ? B64.indexOf(clean[i + 3]) : -1;
    out += String.fromCharCode(((n0 << 2) | (n1 >> 4)) & 255);
    if (n2 >= 0) out += String.fromCharCode(((n1 << 4) | (n2 >> 2)) & 255);
    if (n3 >= 0) out += String.fromCharCode(((n2 << 6) | n3) & 255);
  }
  return out;
}
